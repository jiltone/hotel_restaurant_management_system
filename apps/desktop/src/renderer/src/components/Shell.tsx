import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { can, ROLE_LABELS, type AuthUser, type PermissionArea } from '@tev/shared';
import { ConnectionBanner } from './ConnectionBanner';
import { VersionLine } from './UpdateNotice';
import { NavContext, type Nav, type NavParams } from '../nav';
import { Home } from '../pages/Home';
import { Placeholder } from '../pages/Placeholder';
import { Users } from '../pages/admin/Users';
import { Devices } from '../pages/admin/Devices';
import { SettingsPage } from '../pages/admin/Settings';
import { AuditLog } from '../pages/admin/AuditLog';
import { RoomSetup } from '../pages/admin/RoomSetup';
import { StaffPage } from '../pages/staff/StaffPage';
import { TimeClock } from '../pages/staff/TimeClock';
import { Rota } from '../pages/staff/Rota';
import { Attendance } from '../pages/staff/Attendance';
import { Payroll } from '../pages/staff/Payroll';
import { FrontDesk } from '../pages/frontdesk/FrontDesk';
import { Calendar } from '../pages/frontdesk/Calendar';
import { Reservations } from '../pages/frontdesk/Reservations';
import { NewReservation } from '../pages/frontdesk/NewReservation';
import { ReservationDetail } from '../pages/frontdesk/ReservationDetail';
import { Guests } from '../pages/frontdesk/Guests';
import { Housekeeping } from '../pages/frontdesk/Housekeeping';
import { Pos } from '../pages/pos/Pos';
import { OrderPage } from '../pages/pos/OrderPage';
import { Kitchen } from '../pages/pos/Kitchen';
import { Bills } from '../pages/pos/Bills';
import { MenuSetup } from '../pages/pos/MenuSetup';
import { printKot } from '../pages/pos/common';
import { Stock } from '../pages/inventory/Stock';
import { PurchaseOrders } from '../pages/inventory/PurchaseOrders';
import { NewStockCount, StockCounts } from '../pages/inventory/StockCounts';
import { Recipes } from '../pages/inventory/Recipes';
import { Suppliers } from '../pages/inventory/Suppliers';
import type { KotDto } from '@tev/shared';
import { initials } from '../pages/LockScreen';
import { TrafficLights } from './TrafficLights';
import { Icon } from './Icons';
import logo from '../assets/logo.png';
import logoLight from '../assets/logo-light.png';

const GROUPS = ['Front office', 'Restaurant', 'Inventory', 'Staff', 'Operations', 'Admin'] as const;

interface NavItem {
  id: string;
  label: string;
  area: PermissionArea | null; // null = everyone
  group: (typeof GROUPS)[number];
  phase?: number;
  /** Extra visibility rule on top of the permission area. */
  visible?: (user: AuthUser) => boolean;
  /** Reached from other pages, not listed in the sidebar. */
  hidden?: boolean;
  /** Sidebar item to highlight while this page is open. */
  parent?: string;
  render: (user: AuthUser) => ReactElement;
}

const isManager = (u: AuthUser) => u.role === 'owner' || u.role === 'manager';

const NAV: NavItem[] = [
  { id: 'home', label: 'Home', area: null, group: 'Operations', render: (u) => <Home user={u} /> },
  { id: 'front-desk', label: 'Front desk', area: 'reservations', group: 'Front office', render: () => <FrontDesk /> },
  { id: 'calendar', label: 'Calendar', area: 'reservations', group: 'Front office', render: () => <Calendar /> },
  { id: 'reservations', label: 'Reservations', area: 'reservations', group: 'Front office', render: () => <Reservations /> },
  { id: 'guests', label: 'Guests', area: 'reservations', group: 'Front office', render: () => <Guests /> },
  { id: 'housekeeping', label: 'Housekeeping', area: 'housekeeping', group: 'Front office', render: () => <Housekeeping /> },
  { id: 'new-reservation', label: 'New reservation', area: 'reservations', group: 'Front office', hidden: true, parent: 'reservations', render: () => <NewReservation /> },
  { id: 'reservation', label: 'Reservation', area: 'reservations', group: 'Front office', hidden: true, parent: 'reservations', render: (u) => <ReservationDetail user={u} /> },
  { id: 'pos', label: 'Tables & orders', area: 'orders', group: 'Restaurant', visible: (u) => can(u.role, 'orders', 'write'), render: () => <Pos /> },
  { id: 'order', label: 'Order', area: 'orders', group: 'Restaurant', hidden: true, parent: 'pos', render: (u) => <OrderPage user={u} /> },
  { id: 'kitchen', label: 'Kitchen display', area: 'kots', group: 'Restaurant', render: (u) => <Kitchen user={u} /> },
  { id: 'bills', label: 'Bills', area: 'orders', group: 'Restaurant', visible: (u) => can(u.role, 'orders', 'write'), render: (u) => <Bills user={u} /> },
  { id: 'inventory', label: 'Stock', area: 'inventory', group: 'Inventory', render: (u) => <Stock user={u} /> },
  { id: 'purchase-orders', label: 'Purchase orders', area: 'inventory', group: 'Inventory', render: (u) => <PurchaseOrders user={u} /> },
  { id: 'stock-counts', label: 'Stock counts', area: 'inventory', group: 'Inventory', render: (u) => <StockCounts user={u} /> },
  { id: 'stock-count-new', label: 'New stock count', area: 'inventory', group: 'Inventory', hidden: true, parent: 'stock-counts', visible: (u) => can(u.role, 'inventory', 'write'), render: () => <NewStockCount /> },
  { id: 'recipes', label: 'Recipes', area: 'inventory', group: 'Inventory', render: (u) => <Recipes user={u} /> },
  { id: 'suppliers', label: 'Suppliers', area: 'inventory', group: 'Inventory', render: (u) => <Suppliers user={u} /> },
  { id: 'time-clock', label: 'Time clock', area: 'staff', group: 'Staff', render: () => <TimeClock /> },
  { id: 'rota', label: 'Rota', area: 'staff', group: 'Staff', render: (u) => <Rota user={u} /> },
  { id: 'attendance', label: 'Attendance', area: 'staff', group: 'Staff', render: (u) => <Attendance user={u} /> },
  { id: 'payroll', label: 'Payroll', area: 'staff', group: 'Staff', visible: isManager, render: () => <Payroll /> },
  { id: 'staff', label: 'Staff', area: 'staff', group: 'Staff', render: (u) => <StaffPage user={u} /> },
  { id: 'reports', label: 'Reports', area: 'reports', group: 'Operations', phase: 6, render: () => <Placeholder title="Reports" phase={6} /> },
  { id: 'room-setup', label: 'Room setup', area: 'reservations', group: 'Admin', visible: isManager, render: () => <RoomSetup /> },
  { id: 'menu-setup', label: 'Menu & tables', area: 'menu', group: 'Admin', visible: isManager, render: () => <MenuSetup /> },
  { id: 'users', label: 'Users', area: 'admin', group: 'Admin', render: (u) => <Users me={u} /> },
  { id: 'devices', label: 'Devices', area: 'admin', group: 'Admin', render: () => <Devices /> },
  { id: 'settings', label: 'Settings', area: 'admin', group: 'Admin', render: () => <SettingsPage /> },
  { id: 'audit', label: 'Audit log', area: 'admin', group: 'Admin', render: () => <AuditLog /> },
];

/** Realtime event types that change front-office data. */
const PMS_EVENT = /^(reservation\.|guest\.|room\.|rooms\.|folio\.)/;
/** …and restaurant data. */
const POS_EVENT = /^(order\.|kot\.|bill\.|menu\.|tables\.)/;
/** …and inventory (menu changes alter the recipe list). */
const INV_EVENT = /^(stock\.|purchase_order\.|suppliers\.|menu\.)/;
/** …and staff, rota and attendance. */
const STAFF_EVENT = /^(staff\.|shifts\.|attendance\.)/;

export function Shell({
  user,
  onLock,
  onSwitchUser,
  onSignOut,
}: {
  user: AuthUser;
  onLock: () => void;
  onSwitchUser: () => void;
  onSignOut: () => void;
}) {
  const items = useMemo(
    () => NAV.filter((n) => (n.area === null || can(user.role, n.area, 'read')) && (!n.visible || n.visible(user))),
    [user],
  );
  const [page, setPage] = useState<{ id: string; params: NavParams }>(() => ({
    // Land on the screen each role works from.
    id: ['front-desk', 'pos', 'kitchen', 'inventory'].find((p) => items.some((i) => i.id === p)) ?? 'home',
    params: {},
  }));
  const current = items.find((i) => i.id === page.id) ?? items[0];
  const qc = useQueryClient();
  const nav: Nav = useMemo(() => ({ page: page.id, params: page.params, go: (id, params = {}) => setPage({ id, params }) }), [page]);

  // Live updates: refresh cached data when the server announces a change.
  useEffect(
    () =>
      window.tev.onEvent((e) => {
        if (e.type === 'settings.updated') void qc.invalidateQueries({ queryKey: ['settings'] });
        if (e.type === 'user.updated') void qc.invalidateQueries({ queryKey: ['users'] });
        if (PMS_EVENT.test(e.type)) void qc.invalidateQueries({ queryKey: ['pms'] });
        if (POS_EVENT.test(e.type)) void qc.invalidateQueries({ queryKey: ['pos'] });
        if (INV_EVENT.test(e.type)) void qc.invalidateQueries({ queryKey: ['inv'] });
        if (STAFF_EVENT.test(e.type)) void qc.invalidateQueries({ queryKey: ['staff'] });
        if (e.type.startsWith('housekeeping.')) void qc.invalidateQueries({ queryKey: ['pms'] });
      }),
    [qc],
  );

  // The terminal by the kitchen printer prints every new ticket as it arrives.
  useEffect(() => {
    if (!can(user.role, 'kots', 'read')) return;
    let auto = false;
    void window.tev.print.getConfig().then((c) => (auto = c.autoPrintKots));
    const refresh = setInterval(() => void window.tev.print.getConfig().then((c) => (auto = c.autoPrintKots)), 10_000);
    const off = window.tev.onEvent((e) => {
      if (auto && e.type === 'kot.created') void printKot(e.data as KotDto).catch(() => undefined);
    });
    return () => {
      clearInterval(refresh);
      off();
    };
  }, [user.role]);

  // Ctrl+L / ⌘L locks the screen, like the Mac shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        onLock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onLock]);

  const highlighted = current.parent ?? current.id;
  const name = user.fullName ?? user.username;
  const lockHint = navigator.platform.toLowerCase().includes('mac') ? '⌘L' : 'Ctrl+L';
  return (
    <NavContext.Provider value={nav}>
      <div className="shell">
        <aside className="sidebar no-print">
          <div className="sidebar-top drag">
            <TrafficLights />
          </div>
          <div className="brand">
            {/* Green logo on the light sidebar; white lettering when Windows is in dark mode. */}
            <picture>
              <source srcSet={logoLight} media="(prefers-color-scheme: dark)" />
              <img className="brand-logo" src={logo} alt="" />
            </picture>
            <div>
              <div className="brand-name">Thattagala Ella</div>
              <div className="brand-sub">Nature Villa</div>
            </div>
          </div>
          {GROUPS.map((group) => {
            const groupItems = items.filter((i) => i.group === group && !i.hidden);
            if (!groupItems.length) return null;
            return (
              <nav key={group}>
                <div className="nav-group">{group}</div>
                {groupItems.map((i) => (
                  <button key={i.id} className={`nav-item ${i.id === highlighted ? 'active' : ''}`} onClick={() => nav.go(i.id)}>
                    <Icon name={i.id} />
                    <span className="nav-label">{i.label}</span>
                    {i.phase ? <span className="soon">soon</span> : null}
                  </button>
                ))}
              </nav>
            );
          })}
          <VersionLine />
        </aside>
        <div className="main">
          <header className="topbar drag no-print">
            <ConnectionBanner />
            <div className="spacer" />
            <div className="who">
              <div className="who-text">
                <div className="who-name">{name}</div>
                <div className="who-role">{ROLE_LABELS[user.role]}</div>
              </div>
              <div className="avatar">{initials(name)}</div>
            </div>
            <button className="btn btn-ghost btn-small" onClick={onLock} title={`Lock screen (${lockHint})`}>
              <Icon name="lock" /> Lock
            </button>
            <button className="btn btn-ghost btn-small" onClick={onSwitchUser} title="Switch user">
              <Icon name="switch" /> Switch
            </button>
            <button className="btn btn-ghost btn-small" onClick={onSignOut} title="Sign out">
              <Icon name="signout" />
            </button>
          </header>
          {/* key: remount the page when navigating to a different record */}
          <main className="content" key={`${current.id}:${JSON.stringify(page.params)}`}>
            {current.render(user)}
          </main>
        </div>
      </div>
    </NavContext.Provider>
  );
}
