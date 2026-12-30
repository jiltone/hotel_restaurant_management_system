import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateState } from '../preload/api';

const { autoUpdater } = electronUpdater;

/**
 * Auto-update from GitHub Releases (see "publish" in electron-builder.yml).
 * Only runs in the installed app. New versions download in the background; staff choose
 * when to restart, and an update left pending installs on the next quit.
 */
export class Updater {
  private state: UpdateState = { status: 'idle', current: app.getVersion() };
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly send: (channel: string, payload?: unknown) => void) {}

  get enabled() {
    return app.isPackaged;
  }

  getState(): UpdateState {
    return this.state;
  }

  start() {
    if (!this.enabled) {
      this.set({ status: 'disabled' });
      return;
    }
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('checking-for-update', () => this.set({ status: 'checking' }));
    autoUpdater.on('update-not-available', () => this.set({ status: 'up-to-date', checkedAt: new Date().toISOString() }));
    autoUpdater.on('update-available', (i) => this.set({ status: 'downloading', version: i.version, percent: 0 }));
    autoUpdater.on('download-progress', (p) => this.set({ status: 'downloading', percent: Math.round(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version }));
    autoUpdater.on('error', (e) => {
      const message = String(e?.message ?? e);
      // Nothing released yet counts as up to date, not as a failure.
      if (/No published versions/i.test(message)) this.set({ status: 'up-to-date', checkedAt: new Date().toISOString() });
      else this.set({ status: 'error', error: message.slice(0, 300) });
    });

    void this.check();
    // Reception PCs stay on for days — look again every 4 hours.
    this.timer = setInterval(() => void this.check(), 4 * 60 * 60 * 1000);
  }

  async check() {
    if (!this.enabled) return this.state;
    if (this.state.status === 'downloading' || this.state.status === 'ready') return this.state;
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      /* reported through the 'error' event */
    }
    return this.state;
  }

  install() {
    if (this.state.status !== 'ready') return;
    // Silent install, then relaunch the app.
    autoUpdater.quitAndInstall(true, true);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  private set(patch: Partial<UpdateState>) {
    this.state = { ...this.state, ...patch, current: app.getVersion() };
    if (patch.status && patch.status !== 'error') delete this.state.error;
    this.send('update:state', this.state);
  }
}
