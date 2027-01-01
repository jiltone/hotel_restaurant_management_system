import { useState } from 'react';
import { formatDate, formatMoney, type AuthUser, type StaffDto } from '@tev/shared';
import { send } from '../../api';
import { useNav } from '../../nav';
import { isManager, useStaffAction, useStaffList } from './common';

export function StaffPage({ user }: { user: AuthUser }) {
  const manager = isManager(user);
  const nav = useNav();
  const [showArchived, setShowArchived] = useState(false);
  const staff = useStaffList(showArchived);
  const [editing, setEditing] = useState<StaffDto | 'new' | null>(null);

  if (!manager) {
    const me = staff.data?.[0];
    return (
      <div className="p5">
        <h2>My staff record</h2>
        {!me ? (
          <div className="placeholder">Your login isn’t linked to a staff record yet. An owner links it under Admin → Users.</div>
        ) : (
          <div className="panel">
            <h3>{me.fullName}</h3>
            <div className="muted">{me.position ?? 'No position set'}{me.joinedOn ? ` · joined ${formatDate(me.joinedOn)}` : ''}</div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => nav.go('rota')}>My shifts</button>
              <button className="btn" onClick={() => nav.go('attendance')}>My hours</button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="p5">
      <div className="page-head">
        <div>
          <h2>Staff</h2>
          <div className="muted">Everyone who works at the villa — with or without an app login. A time-clock PIN lets them clock in on any terminal.</div>
        </div>
        <div className="row">
          <label className="check-row"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archived</label>
          <button className="btn btn-primary" onClick={() => setEditing('new')}>New staff member</button>
        </div>
      </div>
      {staff.data && !staff.data.length ? (
        <div className="placeholder">No staff yet. Add the people who work here, then give each a time-clock PIN.</div>
      ) : (
        <table className="table clickable">
          <thead>
            <tr>
              <th>Name</th>
              <th>Position</th>
              <th>Phone</th>
              <th>Pay</th>
              <th>Time clock</th>
              <th>App login</th>
            </tr>
          </thead>
          <tbody>
            {staff.data?.map((s) => (
              <tr key={s.id} className={s.archivedAt ? 'inactive' : ''} onClick={() => setEditing(s)}>
                <td><b>{s.fullName}</b> {s.archivedAt && <span className="badge">archived</span>}</td>
                <td>{s.position ?? '—'}</td>
                <td>{s.phone ?? '—'}</td>
                <td className="small">{s.monthlySalary ? `${formatMoney(s.monthlySalary)} / month` : s.hourlyRate ? `${formatMoney(s.hourlyRate)} / hour` : '—'}</td>
                <td>{s.hasClockPin ? <span className="badge room-clean">PIN set</span> : <span className="badge room-dirty">no PIN</span>}</td>
                <td className="small">{s.usernames.length ? s.usernames.join(', ') : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <StaffSheet staff={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function StaffSheet({ staff, onClose }: { staff: StaffDto | null; onClose: () => void }) {
  const [f, setF] = useState({
    fullName: staff?.fullName ?? '',
    position: staff?.position ?? '',
    phone: staff?.phone ?? '',
    nic: staff?.nic ?? '',
    joinedOn: staff?.joinedOn ?? '',
    pay: staff?.hourlyRate ? 'hourly' : 'monthly',
    amount: staff?.monthlySalary ?? staff?.hourlyRate ?? '',
  });
  const [pin, setPin] = useState('');
  const { run, busy, error, setError } = useStaffAction(onClose);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const amount = f.amount.trim() === '' ? null : Number(f.amount);

  const save = () => {
    if (pin && !/^\d{4,6}$/.test(pin)) return setError('The PIN must be 4 to 6 digits.');
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) return setError('Pay must be a number.');
    const body = {
      fullName: f.fullName.trim(),
      position: f.position.trim() || null,
      phone: f.phone.trim() || null,
      nic: f.nic.trim() || null,
      joinedOn: f.joinedOn || null,
      monthlySalary: f.pay === 'monthly' ? amount : null,
      hourlyRate: f.pay === 'hourly' ? amount : null,
      ...(pin ? { clockPin: pin } : {}),
    };
    void run(() => (staff ? send('PATCH', `/staff/${staff.id}`, body) : send('POST', '/staff', body)));
  };

  return (
    <div className="overlay" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), save())}>
        <h3>{staff ? staff.fullName : 'New staff member'}</h3>
        <div className="form-grid">
          <label className="field wide">Full name<input value={f.fullName} onChange={set('fullName')} autoFocus={!staff} /></label>
          <label className="field">Position<input value={f.position} onChange={set('position')} placeholder="e.g. Housekeeping, Chef, Waiter" /></label>
          <label className="field">Phone<input value={f.phone} onChange={set('phone')} /></label>
          <label className="field">NIC<input value={f.nic} onChange={set('nic')} /></label>
          <label className="field">Joined<input type="date" value={f.joinedOn} onChange={set('joinedOn')} /></label>
          <label className="field">Paid
            <select value={f.pay} onChange={set('pay')}>
              <option value="monthly">Monthly salary</option>
              <option value="hourly">By the hour</option>
            </select>
          </label>
          <label className="field">{f.pay === 'monthly' ? 'Salary per month (LKR)' : 'Rate per hour (LKR)'}<input type="number" min={0} step="any" value={f.amount} onChange={set('amount')} /></label>
        </div>

        <h4 style={{ marginBottom: 6 }}>Time-clock PIN</h4>
        <div className="muted small">They type this on the Time clock to clock in and out. 4 to 6 digits; only they should know it.</div>
        <div className="row" style={{ marginTop: 8 }}>
          <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} placeholder={staff?.hasClockPin ? 'New PIN (leave empty to keep)' : 'Set a PIN'} style={{ width: 220 }} />
          {staff?.hasClockPin && (
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => void run(() => send('PATCH', `/staff/${staff.id}`, { clockPin: null }))}>
              Remove PIN
            </button>
          )}
        </div>
        {staff && staff.usernames.length > 0 && <div className="muted small" style={{ marginTop: 10 }}>App login: {staff.usernames.join(', ')}</div>}

        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          {staff && (
            <button type="button" className="btn" disabled={busy} onClick={() => void run(() => send('PATCH', `/staff/${staff.id}`, { archived: !staff.archivedAt }))}>
              {staff.archivedAt ? 'Restore' : 'Archive (left)'}
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !f.fullName.trim()}>Save</button>
        </div>
      </form>
    </div>
  );
}
