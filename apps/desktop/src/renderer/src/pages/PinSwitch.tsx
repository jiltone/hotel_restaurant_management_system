import { useState, type FormEvent } from 'react';
import type { AuthUser } from '@tev/shared';

/** Quick user switch on a shared terminal (requires the terminal to be registered). */
export function PinSwitch({ onSignedIn, onUsePassword }: { onSignedIn: (u: AuthUser) => void; onUsePassword: () => void }) {
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await window.tev.auth.pin(username.trim(), pin);
    setBusy(false);
    if (res.ok) onSignedIn(res.data);
    else {
      setError(res.message);
      setPin('');
    }
  }

  const press = (d: string) => setPin((p) => (p.length < 6 ? p + d : p));

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1>Switch user</h1>
        <p className="muted">Enter your username and PIN</p>
        <form onSubmit={submit} className="form">
          <label>
            Username
            <input autoFocus value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <div className="pin-dots" aria-label={`${pin.length} digits entered`}>
            {Array.from({ length: 6 }).map((_, i) => (
              <span key={i} className={i < pin.length ? 'filled' : ''} />
            ))}
          </div>
          <div className="keypad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button type="button" key={d} onClick={() => press(d)}>{d}</button>
            ))}
            <button type="button" onClick={() => setPin('')}>Clear</button>
            <button type="button" onClick={() => press('0')}>0</button>
            <button type="button" onClick={() => setPin((p) => p.slice(0, -1))}>⌫</button>
          </div>
          {error && <div className="error">{error}</div>}
          <button className="btn btn-primary" disabled={busy || !username || pin.length < 4}>
            {busy ? 'Checking…' : 'Continue'}
          </button>
          <button type="button" className="link" onClick={onUsePassword}>Sign in with password</button>
        </form>
      </div>
    </div>
  );
}
