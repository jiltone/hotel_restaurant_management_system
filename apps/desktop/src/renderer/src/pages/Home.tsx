import { useQuery } from '@tanstack/react-query';
import { can, ROLE_LABELS, type AuthUser, type FrontDeskDto, type Settings } from '@tev/shared';
import { get } from '../api';
import { useNav } from '../nav';

export function Home({ user }: { user: AuthUser }) {
  const nav = useNav();
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
  const frontOffice = can(user.role, 'reservations', 'read');
  const desk = useQuery({ queryKey: ['pms', 'front-desk'], queryFn: () => get<FrontDeskDto>('/front-desk'), enabled: frontOffice });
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
        <div className="card">
          <div className="card-label">Open orders</div>
          <div className="card-value muted">Phase 3</div>
        </div>
      </div>
    </div>
  );
}
