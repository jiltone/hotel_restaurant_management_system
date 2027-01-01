import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { Session } from './session';
import { getPrinterConfig, listPrinters, printHtml, setPrinterConfig } from './print';
import { Updater } from './updater';

// Optional separate profile (device id, saved session, API URL) — e.g. a second terminal
// on the same PC, or a test instance. Must be set before the app is ready.
if (process.env.TEV_USER_DATA) app.setPath('userData', process.env.TEV_USER_DATA);

let win: BrowserWindow | null = null;
let session: Session;
let updater: Updater;

/** The main window, or null once it has been closed (a closed BrowserWindow throws on use). */
const liveWin = () => (win && !win.isDestroyed() ? win : null);
let quitting = false;
app.on('before-quit', () => {
  quitting = true;
});

// One copy per PC: a second launch hands over to the running copy and exits straight away
// (app.quit() would let this copy carry on starting up).
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  const w = liveWin();
  if (!w) {
    if (app.isReady() && !quitting) createWindow();
    return;
  }
  if (w.isMinimized()) w.restore();
  w.show();
  w.focus();
});

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    title: 'Thattagala Ella — Management',
    show: false,
    autoHideMenuBar: true,
    // macOS-style chrome: no OS title bar. On a Mac the native traffic lights stay
    // (inset); elsewhere the app draws its own (see TrafficLights.tsx).
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 16, y: 18 },
    backgroundColor: '#f5f5f7',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const w = win;
  w.once('ready-to-show', () => liveWin()?.show());
  w.on('closed', () => {
    if (win === w) win = null;
  });
  const sendWindowState = () => {
    const lw = liveWin();
    if (lw) send('window:state', { maximized: lw.isMaximized(), focused: lw.isFocused() });
  };
  for (const ev of ['maximize', 'unmaximize', 'focus', 'blur'] as const) w.on(ev as 'maximize', sendWindowState);

  // External links open in the browser; the app window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

/** Message the renderer — silently dropped while there is no window (timers keep running). */
const send = (channel: string, payload?: unknown) => {
  const w = liveWin();
  if (w && !w.webContents.isDestroyed()) w.webContents.send(channel, payload);
};

app.whenReady().then(() => {
  session = new Session(send);

  ipcMain.handle('config:get', () => session.getConfig());
  ipcMain.handle('config:set', (_e, patch) => session.setConfig(sanitizeConfig(patch)));
  ipcMain.handle('config:test', (_e, url) => testServer(String(url ?? '')));
  ipcMain.handle('auth:session', () => session.restore());
  ipcMain.handle('auth:login', (_e, { username, password }) => session.login(String(username), String(password)));
  ipcMain.handle('auth:pin', (_e, { username, pin }) => session.pin(String(username), String(pin)));
  ipcMain.handle('auth:logout', () => session.logout());
  ipcMain.handle('api:request', (_e, req) => session.request(req));
  ipcMain.handle('connection:get', () => session.getStatus());
  ipcMain.handle('window:info', () => ({ platform: process.platform, maximized: !!liveWin()?.isMaximized(), focused: !!liveWin()?.isFocused() }));
  ipcMain.handle('window:control', (_e, action) => {
    const win = liveWin();
    if (!win) return;
    if (action === 'close') win.close();
    else if (action === 'minimize') win.minimize();
    else if (action === 'toggle-maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    }
  });

  ipcMain.handle('print:printers', () => listPrinters(liveWin()));
  ipcMain.handle('print:config-get', () => getPrinterConfig());
  ipcMain.handle('print:config-set', (_e, patch) => setPrinterConfig(patch));
  ipcMain.handle('print:html', (_e, { html, kind }) => printHtml(html, kind));

  updater = new Updater(send);
  ipcMain.handle('update:state', () => updater.getState());
  ipcMain.handle('update:check', () => updater.check());
  ipcMain.handle('update:install', () => updater.install());

  createWindow();
  session.startHealthChecks();
  // Give the window a moment to load before the first update check.
  setTimeout(() => updater.start(), 5000);
});

app.on('window-all-closed', () => {
  updater?.stop();
  session?.stop();
  app.quit();
});

/**
 * Normalise an address typed on the sign-in screen and check a Thattagala API answers there.
 * "192.168.1.10" or "http://192.168.1.10:4000" become "http://192.168.1.10:4000/v1".
 */
async function testServer(input: string): Promise<{ ok: true; apiUrl: string } | { ok: false; message: string }> {
  let raw = input.trim();
  if (!raw) return { ok: false, message: 'Enter the server address.' };
  if (!/^https?:\/\//i.test(raw)) raw = `http://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, message: 'That is not a valid address.' };
  }
  if (!url.port && url.protocol === 'http:') url.port = '4000';
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path && path !== '' ? path : '/v1';
  const apiUrl = url.toString().replace(/\/+$/, '');
  try {
    const res = await fetch(`${apiUrl}/health`, { signal: AbortSignal.timeout(5000) });
    const body = (await res.json().catch(() => null)) as { status?: string } | null;
    if (res.status === 503) return { ok: false, message: 'The server is running but its database is not. Start the database, then try again.' };
    if (!res.ok || body?.status !== 'ok') {
      return { ok: false, message: `Something answered at ${url.host}, but it is not the Thattagala server. Usually the address is http://<server>:4000/v1.` };
    }
    return { ok: true, apiUrl };
  } catch {
    return { ok: false, message: `No server answered at ${url.host}. Check the address and that the server PC is on.` };
  }
}

function sanitizeConfig(patch: unknown) {
  const p = (patch ?? {}) as Record<string, unknown>;
  const out: { apiUrl?: string; deviceName?: string } = {};
  if (typeof p.apiUrl === 'string' && /^https?:\/\/.+/.test(p.apiUrl)) out.apiUrl = p.apiUrl.trim();
  if (typeof p.deviceName === 'string' && p.deviceName.trim()) out.deviceName = p.deviceName.trim().slice(0, 100);
  return out;
}
