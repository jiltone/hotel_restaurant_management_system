import type { ApiError } from './schemas/common';
import type { TokenPair } from './schemas/auth';

/**
 * Where the client keeps its tokens. Desktop implements this over Electron IPC
 * (refresh token never leaves the main process), mobile over SecureStore.
 */
export interface TokenStore {
  getAccessToken(): Promise<string | null>;
  /** Exchange the stored refresh token for a new pair; return null if refresh failed. */
  refresh(): Promise<string | null>;
  onUnauthorized?(): void;
}

export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiError | null,
  ) {
    super(body?.message ?? `Request failed with status ${status}`);
    this.name = 'ApiRequestError';
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  /** Pass a stable key for mutations that may be retried (offline outbox). */
  idempotencyKey?: string;
  /** Skip the Authorization header (login, refresh). */
  anonymous?: boolean;
  signal?: AbortSignal;
}

function randomUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  // RFC4122 v4 fallback for runtimes without crypto.randomUUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export class ApiClient {
  private refreshing: Promise<string | null> | null = null;

  constructor(
    private baseUrl: string,
    private tokens?: TokenStore,
  ) {}

  setBaseUrl(url: string) {
    this.baseUrl = url;
  }

  getBaseUrl() {
    return this.baseUrl;
  }

  async request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
    const send = async (token: string | null) => {
      const url = new URL(this.baseUrl.replace(/\/$/, '') + path);
      for (const [k, v] of Object.entries(opts.query ?? {})) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
      const method = opts.method ?? 'GET';
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
      if (token) headers.Authorization = `Bearer ${token}`;
      if (method !== 'GET') headers['Idempotency-Key'] = opts.idempotencyKey ?? randomUuid();
      return fetch(url.toString(), {
        method,
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: opts.signal,
      });
    };

    const token = opts.anonymous ? null : ((await this.tokens?.getAccessToken()) ?? null);
    let res = await send(token);

    if (res.status === 401 && !opts.anonymous && this.tokens) {
      const fresh = await this.refreshOnce();
      if (fresh) res = await send(fresh);
      if (res.status === 401) this.tokens.onUnauthorized?.();
    }

    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) throw new ApiRequestError(res.status, data as ApiError | null);
    return data as T;
  }

  /** Collapse concurrent 401s into a single refresh call. */
  private refreshOnce(): Promise<string | null> {
    if (!this.refreshing) {
      this.refreshing = this.tokens!.refresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  get<T>(path: string, query?: RequestOptions['query']) {
    return this.request<T>(path, { query });
  }
  post<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) {
    return this.request<T>(path, { ...opts, method: 'POST', body });
  }
  patch<T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'method' | 'body'> = {}) {
    return this.request<T>(path, { ...opts, method: 'PATCH', body });
  }
  delete<T>(path: string, opts: Omit<RequestOptions, 'method'> = {}) {
    return this.request<T>(path, { ...opts, method: 'DELETE' });
  }

  // ---- Auth helpers (anonymous) ----
  login(body: {
    username: string;
    password: string;
    deviceId: string;
    deviceName?: string;
    deviceKind?: 'desktop' | 'mobile';
  }) {
    return this.post<TokenPair>('/auth/login', body, { anonymous: true });
  }
  pinLogin(body: { username: string; pin: string; deviceId: string }) {
    return this.post<TokenPair>('/auth/pin', body, { anonymous: true });
  }
  refreshTokens(refreshToken: string) {
    return this.post<TokenPair>('/auth/refresh', { refreshToken }, { anonymous: true });
  }
  logout(refreshToken: string) {
    return this.post<void>('/auth/logout', { refreshToken }, { anonymous: true });
  }
}
