import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can, ROLE_LABELS, type AuthUser, type PermissionArea } from '@tev/shared';
import { ConnectionBanner } from './ConnectionBanner';
import { Home } from '../pages/Home';
import { Placeholder } from '../pages/Placeholder';
import { Users } from '../pages/admin/Users';
import { Devices } from '../pages/admin/Devices';
import { SettingsPage } from '../pages/admin/Settings';
import { AuditLog } from '../pages/admin/AuditLog';
import { StaffPage } from '../pages/Staff';

interface NavItem {
  id: string;
  label: string;
  area: PermissionArea | null; // null = everyone
  group: 'Operations' | 'Admin';
  phase?: number;
  render: (user: AuthUser) => ReactElement;
}

const NAV: NavItem[] = [
  { id: 'home', label: 'Home', area: null, group: 'Operations', render: (u) => <Home user={u} /> },
  { id: 'reservations', label: 'Reservations', area: 'reservations', group: 'Operations', phase: 2, render: () => <Placeholder title="Reservations & front desk" phase={2} /> },
  { id: 'housekeeping', label: 'Housekeeping', area: 'housekeeping', group: 'Operations', phase: 2, render: () => <Placeholder title="Housekeeping board" phase={2} /> },
  { id: 'pos', label: 'Restaurant POS', area: 'orders', group: 'Operations', phase: 3, render: () => <Placeholder title="Restaurant POS" phase={3} /> },
  { id: 'kitchen', label: 'Kitchen display', area: 'kots', group: 'Operations', phase: 3, render: () => <Placeholder title="Kitchen display (KOT)" phase={3} /> },
  { id: 'inventory', label: 'Inventory', area: 'inventory', group: 'Operations', phase: 4, render: () => <Placeholder title="Inventory & suppliers" phase={4} /> },
  { id: 'staff', label: 'Staff', area: 'staff', group: 'Operations', render: (u) => <StaffPage user={u} /> },
  { id: 'reports', label: 'Reports', area: 'reports', group: 'Operations', phase: 6, render: () => <Placeholder title="Reports" phase={6} /> },
  { id: 'users', label: 'Users', area: 'admin', group: 'Admin', render: (u) => <Users me={u} /> },
  { id: 'devices', label: 'Devices', area: 'admin', group: 'Admin', render: () => <Devices /> },
  { id: 'settings', label: 'Settings', area: 'admin', group: 'Admin', render: () => <SettingsPage /> },
  { id: 'audit', label: 'Audit log', area: 'admin', group: 'Admin', render: () => <AuditLog /> },
];

export function Shell({ user, onSwitchUser, onSignOut }: { user: AuthUser; onSwitchUser: () => void; onSignOut: () => void }) {
  const items = useMemo(() => NAV.filter((n) => n.area === null || can(user.role, n.area, 'read')), [user.role]);
  const [active, setActive] = useState('home');
  const current = items.find((i) => i.id === active) ?? items[0];
  const qc = useQueryClient();

  // Live updates: refresh cached lists when the server announces a change.
  useEffect(
    () =>
      window.tev.onEvent((e) => {
        if (e.type === 'settings.updated') void qc.invalidateQueries({ queryKey: ['settings'] });
        if (e.type === 'user.updated') void qc.invalidateQueries({ queryKey: ['users'] });
      }),
    [qc],
  );

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">TE</div>
          <div>
            <div className="brand-name">Thattagala Ella</div>
            <div className="brand-sub">Nature Villa</div>
          </div>
        </div>
        {(['Operations', 'Admin'] as const).map((group) => {
          const groupItems = items.filter((i) => i.group === group);
          if (!groupItems.length) return null;
          return (
            <nav key={group}>
              <div className="nav-group">{group}</div>
              {groupItems.map((i) => (
                <button key={i.id} className={`nav-item ${i.id === current.id ? 'active' : ''}`} onClick={() => setActive(i.id)}>
                  {i.label}
                  {i.phase ? <span className="soon">soon</span> : null}
                </button>
              ))}
            </nav>
          );
        })}
      </aside>
      <div className="main">
        <header className="topbar">
          <ConnectionBanner />
          <div className="spacer" />
          <div className="who">
            <div className="who-name">{user.fullName ?? user.username}</div>
            <div className="who-role">{ROLE_LABELS[user.role]}</div>
          </div>
          <button className="btn btn-ghost" onClick={onSwitchUser}>Switch user</button>
          <button className="btn btn-ghost" onClick={onSignOut}>Sign out</button>
        </header>
        <main className="content">{current.render(user)}</main>
      </div>
    </div>
  );
}
