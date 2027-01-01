import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthUser } from '@tev/shared';
import type { DesktopConfig } from '../../../preload/api';
import { TrafficLights } from '../components/TrafficLights';
import { Icon } from '../components/Icons';
import wallpaper from '../assets/wallpaper.jpg';

import logoLight from '../assets/logo-light.png';

export interface LastUser {
  username: string;
  fullName: string | null;
}

const LAST_USER_KEY = 'tev.lastUser';

export function loadLastUser(): LastUser | null {
  try {
    const raw = localStorage.getItem(LAST_USER_KEY);
    return raw ? (JSON.parse(raw) as LastUser) : null;
  } catch {
    return null;
  }
}

export function saveLastUser(u: AuthUser) {
  try {
    localStorage.setItem(LAST_USER_KEY, JSON.stringify({ username: u.username, fullName: u.fullName ?? null }));
  } catch {
    /* not important */
  }
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

type Mode = 'password' | 'pin' | 'server';

/**
 * macOS-style lock / sign-in screen. Shows the last person who used this terminal
 * (like the Mac login window) with a password or PIN field; "Other user" signs in someone else.
 */
export function LockScreen({ onSignedIn, initialMode = 'password' }: { onSignedIn: (u: AuthUser) => void; initialMode?: 'password' | 'pin' }) {
  const now = useClock();
  const [last, setLast] = useState<LastUser | null>(() => loadLastUser());
  const [mode, setMode] = useState<Mode>(initialMode);
  const [username, setUsername] = useState(last?.username ?? '');
  const [secret, setSecret] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [cfg, setCfg] = useState<DesktopConfig | null>(null);
  const secretRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void window.tev.config.get().then(setCfg);
  }, []);

  const switchMode = (m: Mode) => {
    setMode(m);
    setSecret('');
    setError(null);
  };

  async function submit(e?: FormEvent, value = secret) {
    e?.preventDefault();
    if (busy || !username.trim() || !value) return;
    setBusy(true);
    setError(null);
    const res = mode === 'pin' ? await window.tev.auth.pin(username.trim(), value) : await window.tev.auth.login(username.trim(), value);
    setBusy(false);
    if (res.ok) {
      saveLastUser(res.data);
      onSignedIn(res.data);
      return;
    }
    // 404/405 on sign-in means the address is not the API (e.g. a web page or the wrong port).
    setError(res.status === 404 || res.status === 405 ? 'The server address looks wrong. Open Server below and check it.' : res.message);
    setSecret('');
    setShake(true);
    setTimeout(() => setShake(false), 450);
    secretRef.current?.focus();
  }

  // PIN keypad: type digits anywhere; submit once 6 are entered.
  const press = (d: string) => {
    if (secret.length >= 6) return;
    const next = secret + d;
    setSecret(next);
    if (next.length === 6) void submit(undefined, next);
  };
  useEffect(() => {
    if (mode !== 'pin') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') setSecret((p) => p.slice(0, -1));
      else if (e.key === 'Enter') void submit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const otherUser = () => {
    setLast(null);
    setUsername('');
    switchMode(mode === 'server' ? 'password' : mode);
  };

  async function saveServer(e: FormEvent) {
    e.preventDefault();
    if (!cfg || busy) return;
    setBusy(true);
    setError(null);
    const test = await window.tev.config.test(cfg.apiUrl);
    setBusy(false);
    if (!test.ok) {
      setError(test.message);
      return;
    }
    setCfg(await window.tev.config.set({ apiUrl: test.apiUrl, deviceName: cfg.deviceName }));
    switchMode('password');
  }

  const displayName = last ? last.fullName || last.username : null;

  return (
    <div className={`lock ${shake ? 'shake' : ''}`} style={{ backgroundImage: `url(${wallpaper})` }}>
      <div className="lock-chrome drag">
        <TrafficLights />
      </div>

      <div className="lock-date">{now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <div className="lock-time">{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}</div>

      <div className="lock-spacer" />

      <div className="lock-user">
        {displayName ? (
          <>
            <div className="lock-avatar">{initials(displayName)}</div>
            <div className="lock-name">{displayName}</div>
            <div className="lock-sub">{mode === 'pin' ? 'Enter your PIN' : mode === 'server' ? 'Server settings' : 'Enter your password'}</div>
          </>
        ) : (
          <>
            <img className="lock-logo" src={logoLight} alt="Thattagala Ella Nature Villa" />
            <div className="lock-sub" style={{ marginTop: 0 }}>{mode === 'server' ? 'Server settings' : 'Sign in to continue'}</div>
          </>
        )}

        {mode === 'server' ? (
          cfg && (
            <form className="lock-panel" onSubmit={saveServer}>
              <label>
                API address
                <input value={cfg.apiUrl} onChange={(e) => setCfg({ ...cfg, apiUrl: e.target.value })} placeholder="http://192.168.1.10:4000/v1" />
              </label>
              <label>
                This terminal's name
                <input value={cfg.deviceName} onChange={(e) => setCfg({ ...cfg, deviceName: e.target.value })} />
              </label>
              <div className="small" style={{ opacity: 0.75 }}>Device ID: {cfg.deviceId}</div>
              {error && <div className="lock-error">{error}</div>}
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-small" onClick={() => switchMode('password')}>Cancel</button>
                <button className="btn btn-small btn-primary" disabled={busy}>{busy ? 'Checking…' : 'Save'}</button>
              </div>
            </form>
          )
        ) : (
          <form className="lock-form" onSubmit={submit}>
            {!last && (
              <div className="lock-field">
                <input autoFocus placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
              </div>
            )}
            {mode === 'password' ? (
              <div className="lock-field">
                <input
                  ref={secretRef}
                  autoFocus={!!last}
                  type="password"
                  placeholder="Password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  autoComplete="current-password"
                />
                <button className="lock-go" disabled={busy || !username || !secret} aria-label="Sign in">
                  <Icon name="arrow" />
                </button>
              </div>
            ) : (
              <>
                <div className="pin-dots" aria-label={`${secret.length} digits entered`}>
                  {Array.from({ length: 6 }).map((_, i) => (
                    <span key={i} className={i < secret.length ? 'filled' : ''} />
                  ))}
                </div>
                <div className="keypad">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button type="button" key={d} onClick={() => press(d)}>{d}</button>
                  ))}
                  <button type="button" className="key-small" onClick={() => setSecret('')}>Clear</button>
                  <button type="button" onClick={() => press('0')}>0</button>
                  <button type="button" className="key-small" onClick={() => setSecret((p) => p.slice(0, -1))}>Delete</button>
                </div>
                {secret.length >= 4 && secret.length < 6 && (
                  <button className="btn btn-small" disabled={busy || !username}>Unlock</button>
                )}
              </>
            )}
            {busy && <div className="lock-sub" style={{ marginTop: 0 }}>Checking…</div>}
            {error && <div className="lock-error">{error}</div>}
          </form>
        )}

        {mode !== 'server' && (
          <div className="lock-links">
            {mode === 'password' ? (
              <button type="button" onClick={() => switchMode('pin')}>Use PIN</button>
            ) : (
              <button type="button" onClick={() => switchMode('password')}>Use password</button>
            )}
            {last && <button type="button" onClick={otherUser}>Other user…</button>}
            <button type="button" onClick={() => switchMode('server')}>Server</button>
          </div>
        )}
      </div>

      <div className="lock-footer">Thattagala Ella Nature Villa</div>
    </div>
  );
}
