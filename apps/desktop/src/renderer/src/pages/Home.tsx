import { useQuery } from '@tanstack/react-query';
import { ROLE_LABELS, type AuthUser, type Settings } from '@tev/shared';
import { get } from '../api';

export function Home({ user }: { user: AuthUser }) {
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings') });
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
          <div className="card-label">Today's arrivals</div>
          <div className="card-value muted">Phase 2</div>
        </div>
        <div className="card">
          <div className="card-label">Open orders</div>
          <div className="card-value muted">Phase 3</div>
        </div>
      </div>
    </div>
  );
}
