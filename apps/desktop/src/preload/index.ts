import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { TevBridge } from './api';

function subscribe<T>(channel: string, cb: (v: T) => void) {
  const handler = (_: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

const bridge: TevBridge = {
  config: {
    get: () => ipcRenderer.invoke('config:get'),
    set: (patch) => ipcRenderer.invoke('config:set', patch),
  },
  auth: {
    session: () => ipcRenderer.invoke('auth:session'),
    login: (username, password) => ipcRenderer.invoke('auth:login', { username, password }),
    pin: (username, pin) => ipcRenderer.invoke('auth:pin', { username, pin }),
    logout: () => ipcRenderer.invoke('auth:logout'),
  },
  api: (req) => ipcRenderer.invoke('api:request', req),
  onEvent: (cb) => subscribe('realtime:event', cb),
  status: () => ipcRenderer.invoke('connection:get'),
  onStatus: (cb) => subscribe('connection:status', cb),
  onSessionEnded: (cb) => subscribe('auth:ended', cb),
  window: {
    info: () => ipcRenderer.invoke('window:info'),
    control: (action) => ipcRenderer.invoke('window:control', action),
    onState: (cb) => subscribe('window:state', cb),
  },
};

contextBridge.exposeInMainWorld('tev', bridge);
