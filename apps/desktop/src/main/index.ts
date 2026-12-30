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

// One copy per PC: a second launch focuses the window that is already open.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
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
  win.once('ready-to-show', () => win?.show());
  const sendWindowState = () => send('window:state', { maximized: !!win?.isMaximized(), focused: !!win?.isFocused() });
  for (const ev of ['maximize', 'unmaximize', 'focus', 'blur'] as const) win.on(ev as 'maximize', sendWindowState);

  // External links open in the browser; the app window never navigates away.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
}

const send = (channel: string, payload?: unknown) => win?.webContents.send(channel, payload);

app.whenReady().then(() => {
  session = new Session(send);

  ipcMain.handle('config:get', () => session.getConfig());
  ipcMain.handle('config:set', (_e, patch) => session.setConfig(sanitizeConfig(patch)));
  ipcMain.handle('auth:session', () => session.restore());
  ipcMain.handle('auth:login', (_e, { username, password }) => session.login(String(username), String(password)));
  ipcMain.handle('auth:pin', (_e, { username, pin }) => session.pin(String(username), String(pin)));
  ipcMain.handle('auth:logout', () => session.logout());
  ipcMain.handle('api:request', (_e, req) => session.request(req));
  ipcMain.handle('connection:get', () => session.getStatus());
  ipcMain.handle('window:info', () => ({ platform: process.platform, maximized: !!win?.isMaximized(), focused: !!win?.isFocused() }));
  ipcMain.handle('window:control', (_e, action) => {
    if (!win) return;
    if (action === 'close') win.close();
    else if (action === 'minimize') win.minimize();
    else if (action === 'toggle-maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    }
  });

  ipcMain.handle('print:printers', () => listPrinters(win));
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

function sanitizeConfig(patch: unknown) {
  const p = (patch ?? {}) as Record<string, unknown>;
  const out: { apiUrl?: string; deviceName?: string } = {};
  if (typeof p.apiUrl === 'string' && /^https?:\/\/.+/.test(p.apiUrl)) out.apiUrl = p.apiUrl.trim();
  if (typeof p.deviceName === 'string' && p.deviceName.trim()) out.deviceName = p.deviceName.trim().slice(0, 100);
  return out;
}
