import { app, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { DesktopConfig } from '../preload/api';

const configPath = () => join(app.getPath('userData'), 'config.json');
const vaultPath = () => join(app.getPath('userData'), 'session.bin');

const DEFAULT_API_URL = process.env.TEV_API_URL ?? 'http://localhost:4000/v1';

/** Non-secret terminal configuration. The device id is generated once per install. */
export function loadConfig(): DesktopConfig {
  let stored: Partial<DesktopConfig> = {};
  try {
    if (existsSync(configPath())) stored = JSON.parse(readFileSync(configPath(), 'utf8'));
  } catch {
    stored = {};
  }
  const cfg: DesktopConfig = {
    apiUrl: stored.apiUrl ?? DEFAULT_API_URL,
    deviceId: stored.deviceId ?? randomUUID(),
    deviceName: stored.deviceName ?? hostname(),
  };
  // Persist the device id on first run. The API address is only stored once someone
  // sets it explicitly, so a changed default (or TEV_API_URL) still applies.
  if (!stored.deviceId) writeConfig({ ...stored, deviceId: cfg.deviceId, deviceName: cfg.deviceName });
  return cfg;
}

export function saveConfig(cfg: DesktopConfig) {
  writeConfig(cfg);
}

function writeConfig(cfg: Partial<DesktopConfig>) {
  writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
}

/**
 * Refresh token at rest, encrypted with the OS keychain (DPAPI on Windows) via safeStorage.
 * If encryption is unavailable the token is not persisted (user signs in after restart).
 */
export const vault = {
  save(refreshToken: string) {
    if (!safeStorage.isEncryptionAvailable()) return;
    writeFileSync(vaultPath(), safeStorage.encryptString(refreshToken));
  },
  load(): string | null {
    try {
      if (!existsSync(vaultPath()) || !safeStorage.isEncryptionAvailable()) return null;
      return safeStorage.decryptString(readFileSync(vaultPath()));
    } catch {
      return null;
    }
  },
  clear() {
    rmSync(vaultPath(), { force: true });
  },
};
