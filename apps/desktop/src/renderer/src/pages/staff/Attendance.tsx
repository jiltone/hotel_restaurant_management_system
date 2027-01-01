import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, formatHours, localDate, type AttendanceDto, type AuthUser, type StaffDto } from '@tev/shared';
import { get, send } from '../../api';
import { dayLabel, hm, isManager, staffKey, toInstant, useLocalToday, useStaffAction, useStaffList, useTz } from './common';

/** Who worked when: clock records, lateness, forgotten clock-outs, and manager corrections. */
export function Attendance({ user }: { user: AuthUser }) {
  const manager = isManager(user);
  const today = useLocalToday();
  const tz = useTz();
  const [from, setFrom] = useState(() => addDays(today, -6));
  const [to, setTo] = useState(today);
  const [staffId, setStaffId] = useState('');
  const staff = useStaffList(true);
  const rows = useQuery({
    queryKey: staffKey('attendance', from, to, staffId),
    queryFn: () => get<AttendanceDto[]>('/attendance', { from, to, ...(staffId ? { staffId } : {}) }),
    enabled: from <= to,
  });
  const [editing, setEditing] = useState<AttendanceDto | 'new' | null>(null);

  const total = rows.data?.reduce((t, r) => t + r.hours, 0) ?? 0;
  const missing = rows.data?.filter((r) => r.missingClockOut).length ?? 0;
  const late = rows.data?.filter((r) => (r.lateMinutes ?? 0) > 0).length ?? 0;

  return (
    <div className="p5">
      <div className="page-head">
        <div>
          <h2>{manager ? 'Attendance' : 'My hours'}</h2>
          <div className="muted">{manager ? 'Clock records from the Time clock. Fix a forgotten clock-out or add a missed day — every change keeps a reason.' : 'Your clock records. Tell a manager if one is wrong.'}</div>
        </div>
        <div className="row">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          <span className="muted">to</span>
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          {manager && (
            <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">Everyone</option>
              {staff.data?.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
            </select>
          )}
          {manager && <button className="btn btn-primary" onClick={() => setEditing('new')}>Add record</button>}
        </div>
      </div>
      {rows.error && <div className="error">{String((rows.error as Error).message)}</div>}

      <div className="stat-row">
        <div><div className="muted small">Records</div><div className="stat">{rows.data?.length ?? '—'}</div></div>
        <div><div className="muted small">Hours</div><div className="stat">{formatHours(total)}</div></div>
        <div><div className="muted small">Late starts</div><div className="stat">{late}</div></div>
        <div><div className="muted small">Missing clock-out</div><div className={`stat ${missing ? 'warn-text' : ''}`}>{missing}</div></div>
      </div>

      {rows.data && !rows.data.length ? (
        <div className="placeholder" style={{ marginTop: 14 }}>No clock records in these dates.</div>
      ) : (
        <table className={`table ${manager ? 'clickable' : ''}`} style={{ marginTop: 14 }}>
          <thead>
            <tr>
              <th>Day</th>
              {manager && <th>Staff</th>}
              <th>In</th>
              <th>Out</th>
              <th className="right">Hours</th>
              <th>Shift</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.data?.map((r) => (
              <tr key={r.id} onClick={() => manager && setEditing(r)}>
                <td>{dayLabel(r.date)}</td>
                {manager && <td><b>{r.staffName}</b></td>}
                <td>
                  {hm(r.clockIn, tz)}
                  {(r.lateMinutes ?? 0) > 0 && <> <span className="badge room-dirty">{r.lateMinutes} min late</span></>}
                </td>
                <td>
                  {r.clockOut ? (
                    <>
                      {hm(r.clockOut, tz)}
                      {localDate(tz, new Date(r.clockOut)) !== r.date && <span className="small muted"> (next day)</span>}
                    </>
                  ) : r.missingClockOut ? (
                    <span className="badge room-out_of_order">never clocked out</span>
                  ) : (
                    <span className="badge room-clean">on duty</span>
                  )}
                </td>
                <td className="right money">{r.missingClockOut ? '—' : formatHours(r.hours)}</td>
                <td className="small nowrap">{r.shift ? `${r.shift.start}–${r.shift.end}` : '—'}</td>
                <td className="small">
                  {r.edited ? <span className="badge">edited{r.editedByName ? ` by ${r.editedByName}` : ''}</span> : r.source === 'manual' && <span className="badge">added by {r.editedByName ?? 'hand'}</span>} {r.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <AttendanceSheet record={editing === 'new' ? null : editing} staff={staff.data?.filter((s) => !s.archivedAt) ?? []} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AttendanceSheet({ record, staff, onClose }: { record: AttendanceDto | null; staff: StaffDto[]; onClose: () => void }) {
  const tz = useTz();
  const today = useLocalToday();
  const outDate = record?.clockOut ? localDate(tz, new Date(record.clockOut)) : (record?.date ?? today);
  const [staffId, setStaffId] = useState(record?.staffId ?? '');
  const [inDay, setInDay] = useState(record?.date ?? today);
  const [inTime, setInTime] = useState(record ? hm(record.clockIn, tz) : '08:00');
  const [outDay, setOutDay] = useState(outDate);
  const [outTime, setOutTime] = useState(record?.clockOut ? hm(record.clockOut, tz) : record ? '' : '17:00');
  const [note, setNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { run, busy, error, setError } = useStaffAction(onClose);

  const save = () => {
    if (note.trim().length < 3) return setError(record ? 'Say why you are changing it.' : 'Say why this is added by hand.');
    const clockIn = toInstant(inDay, inTime, tz);
    const clockOut = outTime ? toInstant(outDay, outTime, tz) : null;
    if (clockOut && clockOut <= clockIn) return setError('Clock-out must be after clock-in.');
    void run(() =>
      record
        ? send('PATCH', `/attendance/${record.id}`, { clockIn, clockOut, note: note.trim() })
        : send('POST', '/attendance', { staffId, clockIn, clockOut, note: note.trim() }),
    );
  };

  return (
    <div className="overlay" onClick={onClose}>
      <form className="sheet small-sheet" onClick={(e) => e.stopPropagation()} onSubmit={(e) => (e.preventDefault(), save())}>
        <h3>{record ? `Correct record — ${record.staffName}` : 'Add a missed record'}</h3>
        <div className="form-grid one">
          {!record && (
            <label className="field">Staff
              <select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                <option value="">Choose…</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{s.fullName}</option>)}
              </select>
            </label>
          )}
          <div className="row">
            <label className="field">Clock in<input type="date" value={inDay} onChange={(e) => setInDay(e.target.value)} /></label>
            <label className="field">&nbsp;<input type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} /></label>
          </div>
          <div className="row">
            <label className="field">Clock out<input type="date" value={outDay} onChange={(e) => setOutDay(e.target.value)} /></label>
            <label className="field">&nbsp;<input type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} /></label>
            {outTime && <button type="button" className="btn btn-small" onClick={() => setOutTime('')}>Still on duty</button>}
          </div>
          <label className="field">{confirmDelete ? 'Why delete it?' : 'Reason'}<input value={note} onChange={(e) => setNote(e.target.value)} placeholder={record ? 'e.g. forgot to clock out, left at 17:30' : 'e.g. clock terminal was off'} autoFocus /></label>
          {record?.note && <div className="muted small">Earlier note: {record.note}</div>}
        </div>
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          {record && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => {
                if (!confirmDelete) return setConfirmDelete(true);
                if (note.trim().length < 3) return setError('Say why you are deleting it.');
                void run(() => send('DELETE', `/attendance/${record.id}`, { reason: note.trim() }));
              }}
            >
              {confirmDelete ? 'Delete for good' : 'Delete'}
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || (!record && !staffId)}>Save</button>
        </div>
      </form>
    </div>
  );
}
