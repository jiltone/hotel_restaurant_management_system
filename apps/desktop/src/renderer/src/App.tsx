import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { AuthUser } from '@tev/shared';
import { Login } from './pages/Login';
import { PinSwitch } from './pages/PinSwitch';
import { Shell } from './components/Shell';

type View = { kind: 'loading' } | { kind: 'login' } | { kind: 'pin' } | { kind: 'app'; user: AuthUser };

export function App() {
  const [view, setView] = useState<View>({ kind: 'loading' });
  const qc = useQueryClient();

  useEffect(() => {
    window.tev.auth.session().then((u) => setView(u ? { kind: 'app', user: u } : { kind: 'login' }));
    return window.tev.onSessionEnded(() => {
      qc.clear();
      setView({ kind: 'login' });
    });
  }, [qc]);

  const signedIn = (user: AuthUser) => {
    qc.clear();
    setView({ kind: 'app', user });
  };

  switch (view.kind) {
    case 'loading':
      return <div className="center muted">Loading…</div>;
    case 'login':
      return <Login onSignedIn={signedIn} onUsePin={() => setView({ kind: 'pin' })} />;
    case 'pin':
      return <PinSwitch onSignedIn={signedIn} onUsePassword={() => setView({ kind: 'login' })} />;
    case 'app':
      return (
        <Shell
          user={view.user}
          onSwitchUser={async () => {
            await window.tev.auth.logout();
            qc.clear();
            setView({ kind: 'pin' });
          }}
          onSignOut={async () => {
            await window.tev.auth.logout();
            qc.clear();
            setView({ kind: 'login' });
          }}
        />
      );
  }
}
