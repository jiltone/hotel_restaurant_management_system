import type { AuthUser, RealtimeEvent } from '@tev/shared';

export interface DesktopConfig {
  apiUrl: string;
  deviceId: string;
  deviceName: string;
}

export interface ConnectionStatus {
  api: 'online' | 'offline' | 'unknown';
  socket: 'connected' | 'disconnected';
  lastChecked: string | null;
}

export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string; details?: unknown };

export interface ApiRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  idempotencyKey?: string;
}

/** Surface exposed to the renderer by the preload script (window.tev). */
export interface TevBridge {
  config: {
    get(): Promise<DesktopConfig>;
    set(patch: Partial<Pick<DesktopConfig, 'apiUrl' | 'deviceName'>>): Promise<DesktopConfig>;
    /** Normalises an address and checks the API's /health answers there. */
    test(url: string): Promise<{ ok: true; apiUrl: string } | { ok: false; message: string }>;
  };
  auth: {
    session(): Promise<AuthUser | null>;
    login(username: string, password: string): Promise<IpcResult<AuthUser>>;
    pin(username: string, pin: string): Promise<IpcResult<AuthUser>>;
    logout(): Promise<void>;
  };
  api<T = unknown>(req: ApiRequest): Promise<IpcResult<T>>;
  onEvent(cb: (e: RealtimeEvent) => void): () => void;
  status(): Promise<ConnectionStatus>;
  onStatus(cb: (s: ConnectionStatus) => void): () => void;
  onSessionEnded(cb: () => void): () => void;
  window: {
    info(): Promise<WindowInfo>;
    control(action: 'close' | 'minimize' | 'toggle-maximize'): Promise<void>;
    onState(cb: (s: Omit<WindowInfo, 'platform'>) => void): () => void;
  };
  print: {
    printers(): Promise<PrinterInfo[]>;
    getConfig(): Promise<PrinterConfig>;
    setConfig(patch: Partial<PrinterConfig>): Promise<PrinterConfig>;
    html(html: string, kind: 'receipt' | 'kot'): Promise<{ ok: boolean; error?: string }>;
  };
  update: {
    state(): Promise<UpdateState>;
    check(): Promise<UpdateState>;
    install(): Promise<void>;
    onState(cb: (s: UpdateState) => void): () => void;
  };
}

export interface UpdateState {
  /** disabled = running from source (dev), so there is nothing to update. */
  status: 'idle' | 'disabled' | 'checking' | 'up-to-date' | 'downloading' | 'ready' | 'error';
  current: string;
  version?: string;
  percent?: number;
  checkedAt?: string;
  error?: string;
}

export interface PrinterInfo {
  name: string;
  displayName: string;
  isDefault: boolean;
}

export interface PrinterConfig {
  receiptPrinter: string;
  kotPrinter: string;
  autoPrintKots: boolean;
  paperWidthMm: number;
}

export interface WindowInfo {
  platform: string;
  maximized: boolean;
  focused: boolean;
}

declare global {
  interface Window {
    tev: TevBridge;
  }
}
