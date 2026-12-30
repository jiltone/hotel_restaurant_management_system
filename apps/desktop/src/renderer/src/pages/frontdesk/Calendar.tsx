import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, eachNight, formatDate, nightsBetween, type CalendarBookingDto, type CalendarDto } from '@tev/shared';
import { errorText, get } from '../../api';
import { useNav } from '../../nav';
import { pmsKey, RoomStatusBadge, useToday } from './common';

const DAYS = 14;
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function Calendar() {
  const nav = useNav();
  const today = useToday();
  const [start, setStart] = useState<string | null>(null);
  const from = start ?? addDays(today, -1);
  const to = addDays(from, DAYS);
  const days = eachNight(from, to);
  const q = useQuery({ queryKey: pmsKey('calendar', from, to), queryFn: () => get<CalendarDto>('/calendar', { from, to }) });

  const cols = `140px repeat(${DAYS}, minmax(56px, 1fr))`;
  const place = (b: CalendarBookingDto) => {
    const s = Math.max(0, nightsBetween(from, b.startDate));
    const e = Math.min(DAYS, nightsBetween(from, b.endDate));
    return { gridColumn: `${s + 2} / ${e + 2}` };
  };
  const unassigned = q.data?.bookings.filter((b) => !b.roomId && b.status !== 'checked_out') ?? [];

  return (
    <div>
      <div className="page-head">
        <h2>Calendar</h2>
        <div className="row">
          <button className="btn btn-small" onClick={() => setStart(addDays(from, -7))}>◀ Week</button>
          <button className="btn btn-small" onClick={() => setStart(null)}>Today</button>
          <button className="btn btn-small" onClick={() => setStart(addDays(from, 7))}>Week ▶</button>
          <input type="date" value={from} onChange={(e) => e.target.value && setStart(e.target.value)} />
          <button className="btn btn-primary" onClick={() => nav.go('new-reservation')}>+ New reservation</button>
        </div>
      </div>
      {q.error && <div className="error">{errorText(q.error)}</div>}

      <div className="tape">
        <div className="tape-row tape-head" style={{ gridTemplateColumns: cols }}>
          <div className="tape-room">Room</div>
          {days.map((d) => (
            <div key={d} className={`tape-day ${d === today ? 'today' : ''} ${[0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) ? 'weekend' : ''}`}>
              <div className="small">{WEEKDAY[new Date(`${d}T00:00:00Z`).getUTCDay()]}</div>
              <div>{formatDate(d).slice(0, 5)}</div>
            </div>
          ))}
        </div>
        {q.data?.rooms.map((room) => (
          <div key={room.id} className="tape-row" style={{ gridTemplateColumns: cols }}>
            <div className="tape-room" style={{ gridRow: 1 }}>
              <strong>{room.number}</strong> <span className="muted small">{room.roomTypeName}</span>
              <div>
                <RoomStatusBadge status={room.housekeepingStatus} />
              </div>
            </div>
            {days.map((d, i) => (
              <button
                key={d}
                className={`tape-cell ${d === today ? 'today' : ''}`}
                style={{ gridColumn: i + 2, gridRow: 1 }}
                title={`New booking: room ${room.number} from ${formatDate(d)}`}
                onClick={() => nav.go('new-reservation', { arrival: d, roomId: room.id, roomTypeId: room.roomTypeId })}
              />
            ))}
            {q.data.bookings
              .filter((b) => b.roomId === room.id)
              .map((b) => (
                <button
                  key={b.reservationRoomId}
                  className={`tape-bar bar-${b.status}`}
                  style={{ ...place(b), gridRow: 1 }}
                  onClick={() => nav.go('reservation', { id: b.reservationId })}
                  title={`${b.code} — ${b.guestName} (${formatDate(b.startDate)} → ${formatDate(b.endDate)})`}
                >
                  {b.guestName}
                </button>
              ))}
          </div>
        ))}
        {q.data && q.data.rooms.length === 0 && <div className="muted" style={{ padding: 16 }}>No rooms set up yet.</div>}
      </div>

      {unassigned.length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>Needs a room ({unassigned.length})</h3>
          {unassigned.map((b) => (
            <div key={b.reservationRoomId} className="list-row">
              <div>
                <strong>{b.guestName}</strong> <span className="muted small">{b.code}</span>
                <div className="muted small">
                  {formatDate(b.startDate)} → {formatDate(b.endDate)} · {q.data?.rooms.find((r) => r.roomTypeId === b.roomTypeId)?.roomTypeName ?? 'Room type'}
                </div>
              </div>
              <button className="btn btn-small" onClick={() => nav.go('reservation', { id: b.reservationId })}>Assign room</button>
            </div>
          ))}
        </div>
      )}
      <div className="legend small muted">
        <span className="bar-sample bar-tentative" /> Tentative <span className="bar-sample bar-confirmed" /> Confirmed{' '}
        <span className="bar-sample bar-checked_in" /> In house <span className="bar-sample bar-checked_out" /> Checked out · Click an empty
        cell to book that room.
      </div>
    </div>
  );
}
