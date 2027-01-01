import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { formatHours, MISSING_CLOCK_OUT_HOURS, type ClockResultDto, type TimeClockStaffDto } from '@tev/shared';
import { get, send } from '../../api';
import { hm, PinPad, staffKey, useStaffAction, useTz } from './common';

/** A shared terminal where staff pick their name and type their PIN to clock in or out. */
export function TimeClock() {
  const tz = useTz();
  const board = useQuery({ queryKey: staffKey('time-clock'), queryFn: () => get<TimeClockStaffDto[]>('/time-clock'), refetchInterval: 60_000 });
  const [picked, setPicked] = useState<TimeClockStaffDto | null>(null);
  const [pin, setPin] = useState('');
  const [done, setDone] = useState<ClockResultDto | null>(null);
  const [now, setNow] = useState(() => new Date());
  const { run, busy, error, setError } = useStaffAction<ClockResultDto>((r) => {
    setDone(r);
    setPicked(null);
    setPin('');
  });

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  // The confirmation clears itself so the next person sees the names.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(null), 6000);
    return () => clearTimeout(t);
  }, [done]);

  const submit = () => {
    if (!picked || pin.length < 4 || busy) return;
    void run(() => send<ClockResultDto>('POST', '/time-clock', { staffId: picked.id, pin })).then((ok) => ok || setPin(''));
  };

  // Typing digits on a keyboard works as well as tapping.
  useEffect(() => {
    if (!picked) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key)) setPin((p) => (p.length < 6 ? p + e.key : p));
      else if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
      else if (e.key === 'Enter') submit();
      else if (e.key === 'Escape') setPicked(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const onDuty = board.data?.filter((s) => s.onDutySince && now.getTime() - Date.parse(s.onDutySince) <= MISSING_CLOCK_OUT_HOURS * 3600_000).length ?? 0;
  return (
    <div className="p5">
      <div className="page-head">
        <div>
          <h2>Time clock</h2>
          <div className="muted">Tap your name and enter your PIN. The same steps clock you in and out.</div>
        </div>
        <div className="clock-now">
          <div className="clock-time">{hm(now.toISOString(), tz)}</div>
          <div className="muted small">{onDuty} on duty</div>
        </div>
      </div>

      {done && (
        <div className={`clock-done ${done.action}`}>
          <b>{done.staffName}</b> — clocked {done.action} at {hm(done.at, tz)}
          {done.action === 'out' && done.hours !== null && <> · {formatHours(done.hours)} this shift</>}
        </div>
      )}

      {board.data && !board.data.length && <div className="placeholder">No staff yet. A manager adds them on the Staff page and sets a PIN.</div>}
      <div className="clock-grid">
        {board.data?.map((s) => (
          <button
            key={s.id}
            className={`clock-tile ${s.onDutySince ? 'on' : ''}`}
            disabled={!s.hasClockPin}
            title={s.hasClockPin ? undefined : 'No PIN yet — ask a manager to set one on the Staff page'}
            onClick={() => {
              setPicked(s);
              setPin('');
              setError(null);
              setDone(null);
            }}
          >
            <div className="clock-name">{s.fullName}</div>
            <div className="small muted">{s.position ?? ' '}</div>
            <div className="small">
              {s.onDutySince && now.getTime() - Date.parse(s.onDutySince) > MISSING_CLOCK_OUT_HOURS * 3600_000 ? (
                <span className="badge room-out_of_order">never clocked out — ask a manager</span>
              ) : s.onDutySince ? <span className="badge room-clean">on duty since {hm(s.onDutySince, tz)}</span> : s.hasClockPin ? <span className="badge">off</span> : <span className="badge room-dirty">no PIN</span>}
            </div>
            {s.todayShift && <div className="small muted">Shift {s.todayShift.start}–{s.todayShift.end}</div>}
          </button>
        ))}
      </div>

      {picked && (
        <div className="overlay" onClick={() => setPicked(null)}>
          <div className="sheet pin-sheet" onClick={(e) => e.stopPropagation()}>
            <h3>{picked.fullName}</h3>
            <div className="muted">{picked.onDutySince ? `Clock out — on duty since ${hm(picked.onDutySince, tz)}` : 'Clock in'}</div>
            <PinPad value={pin} onChange={setPin} onEnter={submit} disabled={busy} />
            {error && <div className="error">{error}</div>}
            <div className="sheet-actions">
              <button className="btn" onClick={() => setPicked(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
