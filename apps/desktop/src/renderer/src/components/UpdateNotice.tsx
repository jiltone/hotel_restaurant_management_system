import { useEffect, useState } from 'react';
import type { UpdateState } from '../../../preload/api';

export function useUpdateState() {
  const [state, setState] = useState<UpdateState | null>(null);
  useEffect(() => {
    void window.tev.update.state().then(setState);
    return window.tev.update.onState(setState);
  }, []);
  return state;
}

/** Floating card shown once a new version has downloaded (on every screen, locked or not). */
export function UpdateNotice() {
  const s = useUpdateState();
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  if (!s || s.status !== 'ready' || hiddenFor === s.version) return null;
  return (
    <div className="update-card no-print" role="status">
      <div>
        <strong>Update ready</strong>
        <div className="muted small">
          Version {s.version} has downloaded. Restart to use it — takes a few seconds.
        </div>
      </div>
      <div className="update-actions">
        <button className="btn" onClick={() => setHiddenFor(s.version ?? '')}>Later</button>
        <button className="btn btn-primary" onClick={() => void window.tev.update.install()}>Restart now</button>
      </div>
    </div>
  );
}

/** Version line at the foot of the sidebar, with a manual "check for updates". */
export function VersionLine() {
  const s = useUpdateState();
  if (!s) return null;
  const label: Record<UpdateState['status'], string> = {
    idle: 'Check for updates',
    disabled: 'Development build',
    checking: 'Checking…',
    'up-to-date': 'Up to date',
    downloading: `Downloading update${s.percent ? ` ${s.percent}%` : '…'}`,
    ready: `v${s.version} ready — restart`,
    error: 'Update check failed — retry',
  };
  const clickable = s.status === 'idle' || s.status === 'up-to-date' || s.status === 'error' || s.status === 'ready';
  return (
    <div className="version-line">
      <span>v{s.current}</span>
      {clickable ? (
        <button
          className="link"
          title={s.error ?? (s.checkedAt ? `Last checked ${new Date(s.checkedAt).toLocaleString()}` : undefined)}
          onClick={() => void (s.status === 'ready' ? window.tev.update.install() : window.tev.update.check())}
        >
          {label[s.status]}
        </button>
      ) : (
        <span>{label[s.status]}</span>
      )}
    </div>
  );
}
