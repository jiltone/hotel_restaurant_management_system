import { useQuery } from '@tanstack/react-query';
import { can, formatQty, ROLE_LABELS, type AuthUser, type FrontDeskDto, type OrderSummaryDto, type Settings, type StockItemDto, type TimeClockStaffDto, MISSING_CLOCK_OUT_HOURS } from '@tev/shared';
import { get } from '../api';
import { useNav } from '../nav';

export function Home({ user }: { user: AuthUser }) {
  const nav = useNav();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
  const frontOffice = can(user.role, 'reservations', 'read');
  const desk = useQuery({ queryKey: ['pms', 'front-desk'], queryFn: () => get<FrontDeskDto>('/front-desk'), enabled: frontOffice });
  const restaurant = can(user.role, 'orders', 'read');
  const orders = useQuery({ queryKey: ['pos', 'orders', 'active'], queryFn: () => get<OrderSummaryDto[]>('/orders'), enabled: restaurant });
  const stock = can(user.role, 'inventory', 'read');
  const low = useQuery({ queryKey: ['inv', 'items', 'low'], queryFn: () => get<StockItemDto[]>('/stock-items', { belowReorder: true }), enabled: stock });
  const staffArea = can(user.role, 'staff', 'read');
  const clock = useQuery({ queryKey: ['staff', 'time-clock'], queryFn: () => get<TimeClockStaffDto[]>('/time-clock'), enabled: staffArea });
  // A clock-in older than this is a forgotten clock-out, not someone at work.
  const onDuty = clock.data?.filter((s) => s.onDutySince && Date.now() - Date.parse(s.onDutySince) <= MISSING_CLOCK_OUT_HOURS * 3600_000) ?? [];
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <div>
      <h2>
        {greeting}, {user.fullName ?? user.username}
      </h2>
      <p className="muted">
        Signed in as {ROLE_LABELS[user.role]} at {settings.data?.property_name ?? '…'}.
      </p>
      <div className="cards">
        {frontOffice && (
          <>
            <button className="card as-button" onClick={() => nav.go('front-desk')}>
              <div className="card-label">Today's arrivals</div>
              <div className="card-value">{desk.data?.counts.arrivals ?? '—'}</div>
            </button>
            <button className="card as-button" onClick={() => nav.go('front-desk')}>
              <div className="card-label">Rooms occupied</div>
              <div className="card-value">{desk.data ? `${desk.data.counts.occupied} / ${desk.data.counts.rooms}` : '—'}</div>
            </button>
          </>
        )}
        <div className="card">
          <div className="card-label">Check-in / check-out</div>
          <div className="card-value">
            {settings.data ? `${settings.data.check_in_time} / ${settings.data.check_out_time}` : '—'}
          </div>
        </div>
        <div className="card">
          <div className="card-label">Service charge</div>
          <div className="card-value">{settings.data ? `${settings.data.service_charge_pct}%` : '—'}</div>
        </div>
        {restaurant && (
          <button className="card as-button" onClick={() => nav.go(can(user.role, 'orders', 'write') ? 'pos' : 'kitchen')}>
            <div className="card-label">Open orders</div>
            <div className="card-value">{orders.data?.length ?? '—'}</div>
          </button>
        )}
        {stock && (
          <button className="card as-button" onClick={() => nav.go('inventory', { low: '1' })}>
            <div className="card-label">Low stock items</div>
            <div className={`card-value ${low.data?.length ? 'warn' : ''}`}>{low.data?.length ?? '—'}</div>
          </button>
        )}
        {staffArea && (
          <button className="card as-button" onClick={() => nav.go('time-clock')}>
            <div className="card-label">On duty now</div>
            <div className="card-value">{clock.data ? onDuty.length : '—'}</div>
          </button>
        )}
      </div>
      {staffArea && onDuty.length > 0 && (
        <p className="small muted" style={{ marginTop: 12 }}>
          On duty: {onDuty.map((s) => s.fullName).join(', ')}
        </p>
      )}
      {stock && !!low.data?.length && (
        <p className="small muted" style={{ marginTop: 12 }}>
          Low: {low.data.slice(0, 8).map((i) => `${i.name} (${formatQty(i.quantityOnHand)} ${i.unit})`).join(', ')}
          {low.data.length > 8 ? ` and ${low.data.length - 8} more` : ''}
        </p>
      )}
    </div>
  );
}
