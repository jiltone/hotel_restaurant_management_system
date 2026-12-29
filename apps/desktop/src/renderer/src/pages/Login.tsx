import { useEffect, useState, type FormEvent } from 'react';
import type { AuthUser } from '@tev/shared';
import type { DesktopConfig } from '../../../preload/api';

export function Login({ onSignedIn, onUsePin }: { onSignedIn: (u: AuthUser) => void; onUsePin: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState<DesktopConfig | null>(null);
  const [showServer, setShowServer] = useState(false);

  useEffect(() => {
    void window.tev.config.get().then(setCfg);
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await window.tev.auth.login(username.trim(), password);
    setBusy(false);
    if (res.ok) onSignedIn(res.data);
    else setError(res.message);
  }

  async function saveServer(e: FormEvent) {
    e.preventDefault();
    if (!cfg) return;
    setCfg(await window.tev.config.set({ apiUrl: cfg.apiUrl, deviceName: cfg.deviceName }));
    setShowServer(false);
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="brand-mark big">TE</div>
        <h1>Thattagala Ella</h1>
        <p className="muted">Sign in to continue</p>

        {!showServer ? (
          <form onSubmit={submit} className="form">
            <label>
              Username
              <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" />
            </label>
            <label>
              Password
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            </label>
            {error && <div className="error">{error}</div>}
            <button className="btn btn-primary" disabled={busy || !username || !password}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            <div className="auth-links">
              <button type="button" className="link" onClick={onUsePin}>Use PIN instead</button>
              <button type="button" className="link" onClick={() => setShowServer(true)}>Server settings</button>
            </div>
          </form>
        ) : (
          cfg && (
            <form onSubmit={saveServer} className="form">
              <label>
                API address
                <input value={cfg.apiUrl} onChange={(e) => setCfg({ ...cfg, apiUrl: e.target.value })} placeholder="https://api.example.com/v1" />
              </label>
              <label>
                This terminal's name
                <input value={cfg.deviceName} onChange={(e) => setCfg({ ...cfg, deviceName: e.target.value })} />
              </label>
              <div className="muted small">Device ID: {cfg.deviceId}</div>
              <button className="btn btn-primary">Save</button>
              <button type="button" className="link" onClick={() => setShowServer(false)}>Back</button>
            </form>
          )
        )}
      </div>
    </div>
  );
}
