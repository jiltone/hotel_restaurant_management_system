import { useEffect, useState } from 'react';
import type { ConnectionStatus } from '../../../preload/api';

/** Online / offline indicator. (Pending-changes count arrives with the Phase 7 outbox.) */
export function ConnectionBanner() {
  const [s, setS] = useState<ConnectionStatus | null>(null);
  useEffect(() => {
    void window.tev.status().then(setS);
    return window.tev.onStatus(setS);
  }, []);
  if (!s || s.api === 'unknown') return null;

  if (s.api === 'offline') {
    return (
      <div className="banner banner-offline" role="status">
        Offline — cannot reach the server. Changes can't be saved until the connection returns.
      </div>
    );
  }
  return (
    <div className="status-pill" title={`Last checked ${s.lastChecked ? new Date(s.lastChecked).toLocaleTimeString() : '—'}`}>
      <span className={`dot ${s.socket === 'connected' ? 'dot-ok' : 'dot-warn'}`} />
      {s.socket === 'connected' ? 'Online' : 'Online (live updates reconnecting)'}
    </div>
  );
}
