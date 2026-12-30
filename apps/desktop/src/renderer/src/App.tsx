import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AuthUser } from '@tev/shared';
import { LockScreen, saveLastUser } from './pages/LockScreen';
import { Shell } from './components/Shell';
import { UpdateNotice } from './components/UpdateNotice';

type View = { kind: 'loading' } | { kind: 'lock'; mode: 'password' | 'pin'; key: number } | { kind: 'app'; user: AuthUser };

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const qc = useQueryClient();
  const lock = (mode: 'password' | 'pin' = 'password') => setView({ kind: 'lock', mode, key: Date.now() });

  useEffect(() => {
    window.tev.auth.session().then((u) => {
      if (u) {
        saveLastUser(u);
        setView({ kind: 'app', user: u });
      } else lock();
    });
    return window.tev.onSessionEnded(() => {
      qc.clear();
      lock();
    });
  }, [qc]);

  const signedIn = (user: AuthUser) => {
    qc.clear();
    setView({ kind: 'app', user });
  };

  const end = async (mode: 'password' | 'pin', forgetUser = false) => {
    await window.tev.auth.logout();
    qc.clear();
    if (forgetUser) {
      try {
        localStorage.removeItem('tev.lastUser');
      } catch {
        /* ignore */
      }
    }
    lock(mode);
  };

  return (
    <>
      {renderView()}
      <UpdateNotice />
    </>
  );

  function renderView() {
    switch (view.kind) {
      case 'loading':
        return <div className="center muted">Loading…</div>;
      case 'lock':
        return <LockScreen key={view.key} initialMode={view.mode} onSignedIn={signedIn} />;
      case 'app':
        return (
          <Shell
            user={view.user}
            onLock={() => void end('password')}
            onSwitchUser={() => void end('pin', true)}
            onSignOut={() => void end('password', true)}
          />
        );
    }
  }
}
