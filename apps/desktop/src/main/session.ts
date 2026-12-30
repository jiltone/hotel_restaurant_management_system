import { ApiClient, ApiRequestError, WS_NAMESPACE, type AuthUser, type TokenPair } from '@tev/shared';
import { io, type Socket } from 'socket.io-client';
import type { ApiRequest, ConnectionStatus, DesktopConfig, IpcResult } from '../preload/api';
import { loadConfig, saveConfig, vault } from './store';

type Emit = (channel: string, payload?: unknown) => void;

/**
 * Owns everything secret: tokens live only in this (main) process. The renderer asks
 * for data over IPC and receives realtime events, never tokens.
 */
export class Session {
  private cfg: DesktopConfig = loadConfig();
  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  private user: AuthUser | null = null;
  private socket: Socket | null = null;
  private status: ConnectionStatus = { api: 'unknown', socket: 'disconnected', lastChecked: null };
  private healthTimer: NodeJS.Timeout | null = null;

  private readonly client = new ApiClient(this.cfg.apiUrl, {
    getAccessToken: async () => this.accessToken,
    refresh: () => this.refresh(),
    onUnauthorized: () => this.end(),
  });

  constructor(private readonly emit: Emit) {}

  getStatus() {
    return this.status;
  }

  // ── config ──
  getConfig() {
    return this.cfg;
  }
  setConfig(patch: Partial<Pick<DesktopConfig, 'apiUrl' | 'deviceName'>>) {
    this.cfg = { ...this.cfg, ...patch };
    saveConfig(this.cfg);
    this.client.setBaseUrl(this.cfg.apiUrl);
    void this.checkHealth();
    return this.cfg;
  }

  // ── auth ──
  /** Restore a session from the stored refresh token (app start). */
  async restore(): Promise<AuthUser | null> {
    if (this.user) return this.user;
    this.refreshToken = vault.load();
    if (!this.refreshToken) return null;
    await this.refresh();
    return this.user;
  }

  async login(username: string, password: string): Promise<IpcResult<AuthUser>> {
    return this.signIn(() =>
      this.client.login({
        username,
        password,
        deviceId: this.cfg.deviceId,
        deviceName: this.cfg.deviceName,
        deviceKind: 'desktop',
      }),
    );
  }

  async pin(username: string, pin: string): Promise<IpcResult<AuthUser>> {
    // Switching user: end the current session first.
    await this.logout();
    return this.signIn(() => this.client.pinLogin({ username, pin, deviceId: this.cfg.deviceId }));
  }

  async logout() {
    const rt = this.refreshToken;
    this.clear();
    if (rt) await this.client.logout(rt).catch(() => undefined);
  }

  // ── API proxy ──
  async request<T>(req: ApiRequest): Promise<IpcResult<T>> {
    if (!req.path.startsWith('/') || req.path.startsWith('/auth/')) {
      return { ok: false, status: 400, message: 'Invalid path' };
    }
    try {
      const data = await this.client.request<T>(req.path, {
        method: req.method,
        body: req.body,
        query: req.query,
        idempotencyKey: req.idempotencyKey,
      });
      return { ok: true, data };
    } catch (e) {
      return toIpcError(e);
    }
  }

  // ── connection status ──
  startHealthChecks() {
    void this.checkHealth();
    this.healthTimer = setInterval(() => void this.checkHealth(), 15_000);
  }

  stop() {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.socket?.disconnect();
  }

  private async checkHealth() {
    let api: ConnectionStatus['api'] = 'offline';
    try {
      const res = await fetch(this.cfg.apiUrl.replace(/\/$/, '') + '/health', { signal: AbortSignal.timeout(5000) });
      api = res.ok ? 'online' : 'offline';
    } catch {
      api = 'offline';
    }
    this.setStatus({ api, lastChecked: new Date().toISOString() });
  }

  private setStatus(patch: Partial<ConnectionStatus>) {
    this.status = { ...this.status, ...patch };
    this.emit('connection:status', this.status);
  }

  // ── internals ──
  private async signIn(fn: () => Promise<TokenPair>): Promise<IpcResult<AuthUser>> {
    try {
      this.accept(await fn());
      return { ok: true, data: this.user! };
    } catch (e) {
      return toIpcError(e);
    }
  }

  private accept(pair: TokenPair) {
    this.accessToken = pair.accessToken;
    this.refreshToken = pair.refreshToken;
    this.user = pair.user;
    vault.save(pair.refreshToken);
    this.connectSocket();
  }

  /** Returns the new access token, or null if the session could not be refreshed. */
  private async refresh(): Promise<string | null> {
    if (!this.refreshToken) return null;
    try {
      this.accept(await this.client.refreshTokens(this.refreshToken));
      return this.accessToken;
    } catch (e) {
      // Network failure: keep the refresh token and try again later (offline tolerance).
      if (e instanceof ApiRequestError && e.status === 401) this.end();
      return null;
    }
  }

  private connectSocket() {
    if (this.socket) {
      // socket.io re-reads auth on reconnect; force one so the new token is used.
      this.socket.disconnect().connect();
      return;
    }
    const base = new URL(this.cfg.apiUrl);
    this.socket = io(`${base.protocol}//${base.host}${WS_NAMESPACE}`, {
      transports: ['websocket'],
      auth: (cb) => cb({ token: this.accessToken }),
      reconnectionDelayMax: 10_000,
    });
    this.socket.on('connect', () => this.setStatus({ socket: 'connected' }));
    this.socket.on('disconnect', () => this.setStatus({ socket: 'disconnected' }));
    this.socket.on('connect_error', (e) => console.warn('[realtime] connect failed:', e.message));
    this.socket.on('event', (e) => this.emit('realtime:event', e));
    this.socket.on('unauthorized', () => void this.refresh());
  }

  private clear() {
    this.accessToken = null;
    this.refreshToken = null;
    this.user = null;
    vault.clear();
    this.socket?.disconnect();
    this.socket = null;
    this.setStatus({ socket: 'disconnected' });
  }

  /** Session is no longer valid (revoked, expired, deactivated). */
  private end() {
    if (!this.user && !this.refreshToken) return;
    this.clear();
    this.emit('auth:ended');
  }
}

function toIpcError(e: unknown): { ok: false; status: number; message: string; details?: unknown } {
  if (e instanceof ApiRequestError) {
    return { ok: false, status: e.status, message: e.message, details: e.body?.details };
  }
  return { ok: false, status: 0, message: 'Cannot reach the server. Check the connection.' };
}
