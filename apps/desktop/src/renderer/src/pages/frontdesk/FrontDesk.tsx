import { useQuery } from '@tanstack/react-query';
import { formatDate, type FrontDeskDto, type ReservationSummaryDto } from '@tev/shared';
import { errorText, get } from '../../api';
import { useNav } from '../../nav';
import { pmsKey, RoomStatusBadge, StatusBadge } from './common';

export function FrontDesk() {
  const nav = useNav();
  const q = useQuery({ queryKey: pmsKey('front-desk'), queryFn: () => get<FrontDeskDto>('/front-desk'), refetchInterval: 60_000 });
  const d = q.data;

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Front desk</h2>
          <p className="muted">{d ? formatDate(d.date) : '…'}</p>
        </div>
        <button className="btn btn-primary" onClick={() => nav.go('new-reservation')}>+ New reservation</button>
      </div>
      {q.error && <div className="error">{errorText(q.error)}</div>}

      {d && (
        <>
          <div className="cards">
            <Stat label="Occupied" value={`${d.counts.occupied} / ${d.counts.rooms}`} />
            <Stat label="Arrivals today" value={d.counts.arrivals} />
            <Stat label="Departures due" value={d.counts.departures} />
            <Stat label="Rooms to clean" value={d.counts.dirty} warn={d.counts.dirty > 0} />
            {d.counts.outOfOrder > 0 && <Stat label="Out of order" value={d.counts.outOfOrder} warn />}
          </div>

          {d.counts.rooms === 0 && (
            <div className="placeholder" style={{ marginTop: 20 }}>
              <strong>No rooms yet.</strong> An owner or manager can add room types and rooms under <em>Admin → Room setup</em>.
            </div>
          )}

          <div className="grid-2">
            <ResList title="Arrivals" empty="No arrivals today" items={d.arrivals} onOpen={(id) => nav.go('reservation', { id })} action="Check in" />
            <ResList title="Departures" empty="No departures due" items={d.departures} onOpen={(id) => nav.go('reservation', { id })} action="Check out" />
          </div>

          <h3>Room board</h3>
          <div className="room-board">
            {d.rooms.map((r) => (
              <button
                key={r.id}
                className={`room-tile room-${r.housekeepingStatus} ${r.occupiedBy ? 'occupied' : ''}`}
                onClick={() => (r.occupiedBy ? nav.go('reservation', { id: r.occupiedBy.reservationId }) : nav.go('housekeeping'))}
                title={r.occupiedBy ? `${r.occupiedBy.code} — ${r.occupiedBy.guestName}` : r.roomTypeName}
              >
                <div className="room-no">{r.number}</div>
                <div className="room-type">{r.roomTypeName}</div>
                <div className="room-guest">{r.occupiedBy ? r.occupiedBy.guestName : 'Vacant'}</div>
                <RoomStatusBadge status={r.housekeepingStatus} />
              </button>
            ))}
          </div>

          <h3>In house ({d.inHouse.length})</h3>
          <ResTable items={d.inHouse} onOpen={(id) => nav.go('reservation', { id })} />
        </>
      )}
    </div>
  );
}

function Stat({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <div className="card">
      <div className="card-label">{label}</div>
      <div className={`card-value ${warn ? 'warn' : ''}`}>{value}</div>
    </div>
  );
}

function ResList({
  title,
  empty,
  items,
  onOpen,
  action,
}: {
  title: string;
  empty: string;
  items: ReservationSummaryDto[];
  onOpen: (id: string) => void;
  action: string;
}) {
  return (
    <div className="panel">
      <h3>
        {title} <span className="muted">({items.length})</span>
      </h3>
      {items.length === 0 && <div className="muted small">{empty}</div>}
      {items.map((r) => (
        <div key={r.id} className="list-row">
          <div>
            <div>
              <strong>{r.guest.fullName}</strong> <span className="muted small">{r.code}</span>
            </div>
            <div className="muted small">
              {r.rooms.map((x) => x.roomNumber ?? `${x.roomTypeName} (unassigned)`).join(', ')} · {r.nights} night(s) · {r.adults + r.children} guest(s)
            </div>
          </div>
          <button className="btn btn-small" onClick={() => onOpen(r.id)}>{action}</button>
        </div>
      ))}
    </div>
  );
}

export function ResTable({ items, onOpen }: { items: ReservationSummaryDto[]; onOpen: (id: string) => void }) {
  if (!items.length) return <div className="muted small">None.</div>;
  return (
    <table className="table clickable">
      <thead>
        <tr>
          <th>Code</th>
          <th>Guest</th>
          <th>Rooms</th>
          <th>Arrival</th>
          <th>Departure</th>
          <th>Guests</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {items.map((r) => (
          <tr key={r.id} onClick={() => onOpen(r.id)}>
            <td className="nowrap">{r.code}</td>
            <td>{r.guest.fullName}</td>
            <td>{r.rooms.map((x) => x.roomNumber ?? `${x.roomTypeName}*`).join(', ')}</td>
            <td className="nowrap">{formatDate(r.arrival)}</td>
            <td className="nowrap">{formatDate(r.departure)}</td>
            <td>
              {r.adults}
              {r.children ? ` + ${r.children}` : ''}
            </td>
            <td>
              <StatusBadge status={r.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
