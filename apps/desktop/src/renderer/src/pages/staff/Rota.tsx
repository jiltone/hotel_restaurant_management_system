import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, formatHours, weekStart, type AuthUser, type ShiftDto, type StaffDto } from '@tev/shared';
import { get, send } from '../../api';
import { dayLabel, isManager, staffKey, useLocalToday, useStaffAction, useStaffList } from './common';

interface Editing {
  staff: StaffDto;
  date: string;
  shift: ShiftDto | null;
}

/** Weekly rota: one row per person, one column per day. */
export function Rota({ user }: { user: AuthUser }) {
  const manager = isManager(user);
  const today = useLocalToday();
  const [week, setWeek] = useState(() => weekStart(today));
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const staff = useStaffList();
  const shifts = useQuery({ queryKey: staffKey('shifts', week), queryFn: () => get<ShiftDto[]>('/shifts', { from: week, to: days[6] }) });
  const [editing, setEditing] = useState<Editing | null>(null);
  const copy = useStaffAction<{ copied: number; skipped: number }>((r) => setCopyNote(`Copied ${r.copied} shift${r.copied === 1 ? '' : 's'}${r.skipped ? `, skipped ${r.skipped} that clashed` : ''}.`));
  const [copyNote, setCopyNote] = useState<string | null>(null);

  const cell = (staffId: string, date: string) => shifts.data?.filter((s) => s.staffId === staffId && s.date === date) ?? [];
  const weekHours = (staffId: string) => shifts.data?.filter((s) => s.staffId === staffId).reduce((t, s) => t + s.hours, 0) ?? 0;

  return (
    <div className="p5">
      <div className="page-head">
        <div>
          <h2>{manager ? 'Rota' : 'My shifts'}</h2>
          <div className="muted">{manager ? 'Plan who works when. Click a day to add a shift, or a shift to change it.' : 'Your planned shifts. Ask a manager to change them.'}</div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setWeek(addDays(week, -7))}>‹</button>
          <button className="btn" onClick={() => setWeek(weekStart(today))}>This week</button>
          <button className="btn" onClick={() => setWeek(addDays(week, 7))}>›</button>
          {manager && (
            <button
              className="btn"
              disabled={copy.busy}
              onClick={() => {
                setCopyNote(null);
                void copy.run(() => send('POST', '/shifts/copy-week', { fromWeek: addDays(week, -7), toWeek: week }));
              }}
            >
              Copy last week
            </button>
          )}
        </div>
      </div>
      {copy.error && <div className="error">{copy.error}</div>}
      {copyNote && <div className="notice">{copyNote}</div>}

      <div className="rota-wrap">
        <table className="table rota">
          <thead>
            <tr>
              <th>Staff</th>
              {days.map((d) => (
                <th key={d} className={d === today ? 'today' : ''}>{dayLabel(d)}</th>
              ))}
              <th className="right">Hours</th>
            </tr>
          </thead>
          <tbody>
            {staff.data?.map((p) => (
              <tr key={p.id}>
                <td>
                  <b>{p.fullName}</b>
                  <div className="small muted">{p.position ?? ''}</div>
                </td>
                {days.map((d) => (
                  <td key={d} className={`rota-cell ${d === today ? 'today' : ''} ${manager ? 'editable' : ''}`} onClick={() => manager && setEditing({ staff: p, date: d, shift: null })}>
                    {cell(p.id, d).map((s) => (
                      <div
                        key={s.id}
                        className="shift-chip"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (manager) setEditing({ staff: p, date: d, shift: s });
                        }}
                      >
                        {s.start}–{s.end}
                        {s.roleNote && <div className="small">{s.roleNote}</div>}
                      </div>
                    ))}
                  </td>
                ))}
                <td className="right money">{formatHours(weekHours(p.id))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {staff.data && !staff.data.length && <div className="placeholder">{manager ? 'Add staff on the Staff page first.' : 'Your login isn’t linked to a staff record yet.'}</div>}
      {editing && <ShiftSheet {...editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ShiftSheet({ staff, date, shift, onClose }: Editing & { onClose: () => void }) {
  const [day, setDay] = useState(shift?.date ?? date);
  const [start, setStart] = useState(shift?.start ?? '08:00');
  const [end, setEnd] = useState(shift?.end ?? '17:00');
  const [roleNote, setRoleNote] = useState(shift?.roleNote ?? '');
  const { run, busy, error } = useStaffAction(onClose);
  const overnight = end <= start;
  const body = { date: day, start, end, roleNote: roleNote.trim() || null };
  return (
    <div className="overlay" onClick={onClose}>
      <form
        className="sheet small-sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => (shift ? send('PATCH', `/shifts/${shift.id}`, body) : send('POST', '/shifts', { staffId: staff.id, ...body })));
        }}
      >
        <h3>{shift ? 'Change shift' : 'New shift'} — {staff.fullName}</h3>
        <div className="form-grid one">
          <label className="field">Day<input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
          <div className="row">
            <label className="field">Starts<input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label className="field">Ends<input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
          </div>
          {overnight && <div className="muted small">Ends the next morning.</div>}
          <label className="field">Note<input value={roleNote} onChange={(e) => setRoleNote(e.target.value)} placeholder="e.g. Kitchen, Night reception" /></label>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          {shift && (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void run(() => send('DELETE', `/shifts/${shift.id}`))}>
              Delete
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>Save</button>
        </div>
      </form>
    </div>
  );
}
