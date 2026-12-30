import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ORDER_TYPE_LABELS, type OrderDto, type OrderSummaryDto, type OrderType, type TableStatusDto } from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { Money } from '../frontdesk/common';
import { ago, OrderBadge, posKey, useInHouse, useTick } from './common';
import { PrintersDialog } from './PrintersDialog';

/** Restaurant floor: tables, takeaway and room-service orders. */
export function Pos() {
  useTick();
  const nav = useNav();
  const tables = useQuery({ queryKey: posKey('tables-status'), queryFn: () => get<TableStatusDto[]>('/tables/status'), refetchInterval: 60_000 });
  const active = useQuery({ queryKey: posKey('orders', 'active'), queryFn: () => get<OrderSummaryDto[]>('/orders', { status: 'active' }) });
  const [seat, setSeat] = useState<TableStatusDto | null>(null);
  const [roomService, setRoomService] = useState(false);
  const [printers, setPrinters] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useMutation({
    mutationFn: (body: { type: OrderType; tableId?: string; reservationId?: string; covers?: number | null; notes?: string | null }) => send<OrderDto>('POST', '/orders', body),
    onSuccess: (o) => nav.go('order', { id: o.id }),
    onError: (e) => setError(errorText(e)),
  });

  const others = (active.data ?? []).filter((o) => !o.table);
  const areas = [...new Set((tables.data ?? []).map((t) => t.area ?? ''))];

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Restaurant</h2>
          <div className="muted">
            {(tables.data ?? []).filter((t) => t.orders.length).length} of {tables.data?.length ?? 0} tables seated · {active.data?.length ?? 0} open orders
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setPrinters(true)}>Printers…</button>
          <button className="btn" onClick={() => setRoomService(true)}>+ Room service</button>
          <button className="btn btn-primary" onClick={() => open.mutate({ type: 'takeaway' })} disabled={open.isPending}>
            + Takeaway
          </button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}

      {tables.data && !tables.data.length && (
        <div className="placeholder">
          <b>No tables yet.</b> An owner or manager can add tables and the menu under <i>Admin → Menu &amp; tables</i>.
        </div>
      )}

      {areas.map((area) => (
        <div key={area}>
          {areas.length > 1 && <h4>{area || 'Other tables'}</h4>}
          <div className="table-board">
            {(tables.data ?? [])
              .filter((t) => (t.area ?? '') === area)
              .map((t) => {
                const busy = t.orders.length > 0;
                const ready = t.orders.reduce((s, o) => s + o.readyKots, 0);
                return (
                  <button
                    key={t.id}
                    className={`table-tile ${busy ? 'busy' : 'free'}`}
                    onClick={() => (busy && t.orders.length === 1 ? nav.go('order', { id: t.orders[0].id }) : setSeat(t))}
                  >
                    <div className="table-label">{t.label}</div>
                    {busy ? (
                      <>
                        <div className="table-total">
                          <Money value={t.total} />
                        </div>
                        <div className="small muted">
                          {t.orders.map((o) => `#${o.number}`).join(' ')} · {ago(t.orders[0].openedAt)}
                        </div>
                        {ready > 0 && <span className="badge kot-ready">{ready} ready</span>}
                      </>
                    ) : (
                      <div className="small muted">{t.seats} seats · free</div>
                    )}
                  </button>
                );
              })}
          </div>
        </div>
      ))}

      <h3>Takeaway &amp; room service</h3>
      {!others.length ? (
        <p className="muted">None open.</p>
      ) : (
        <div className="panel">
          {others.map((o) => (
            <button key={o.id} className="list-row as-button" onClick={() => nav.go('order', { id: o.id })}>
              <div>
                <b>#{o.number}</b> {ORDER_TYPE_LABELS[o.type]}
                {o.reservation && (
                  <span className="muted">
                    {' '}
                    · Room {o.reservation.rooms.join(', ')} · {o.reservation.guestName}
                  </span>
                )}
                <div className="small muted">
                  {ago(o.createdAt)}
                  {o.waiter ? ` · ${o.waiter.name}` : ''}
                </div>
              </div>
              <div className="row">
                <OrderBadge status={o.status} />
                <Money value={o.total} />
              </div>
            </button>
          ))}
        </div>
      )}

      {seat && <SeatDialog table={seat} busy={open.isPending} onClose={() => setSeat(null)} onOpen={(covers) => open.mutate({ type: 'dine_in', tableId: seat.id, covers })} />}
      {roomService && (
        <RoomServiceDialog
          busy={open.isPending}
          onClose={() => setRoomService(false)}
          onOpen={(reservationId) => open.mutate({ type: 'room_service', reservationId })}
        />
      )}
      {printers && <PrintersDialog onClose={() => setPrinters(false)} />}
    </div>
  );
}

function SeatDialog({ table, busy, onClose, onOpen }: { table: TableStatusDto; busy: boolean; onClose: () => void; onOpen: (covers: number) => void }) {
  const nav = useNav();
  const [covers, setCovers] = useState(Math.min(2, table.seats));
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet small-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Table {table.label}</h3>
        {table.orders.length > 0 && (
          <div className="panel flat">
            {table.orders.map((o) => (
              <button key={o.id} className="list-row as-button" onClick={() => nav.go('order', { id: o.id })}>
                <span>
                  <b>#{o.number}</b> · {ago(o.openedAt)}
                  {o.waiterName ? ` · ${o.waiterName}` : ''}
                </span>
                <Money value={o.total} />
              </button>
            ))}
          </div>
        )}
        <div className="field">
          Guests
          <div className="stepper">
            <button type="button" className="btn" onClick={() => setCovers((c) => Math.max(1, c - 1))}>−</button>
            <span className="stepper-value">{covers}</span>
            <button type="button" className="btn" onClick={() => setCovers((c) => Math.min(99, c + 1))}>+</button>
          </div>
        </div>
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy} onClick={() => onOpen(covers)} autoFocus>
            {table.orders.length ? 'New order on this table' : 'Open table'}
          </button>
        </div>
      </div>
    </div>
  );
}

function RoomServiceDialog({ busy, onClose, onOpen }: { busy: boolean; onClose: () => void; onOpen: (reservationId: string) => void }) {
  const guests = useInHouse();
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet small-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Room service for…</h3>
        {guests.isLoading && <p className="muted">Loading…</p>}
        {guests.data && !guests.data.length && <p className="muted">No guests are checked in.</p>}
        <div className="panel flat">
          {guests.data?.map((g) => (
            <button key={g.reservationId} className="list-row as-button" disabled={busy} onClick={() => onOpen(g.reservationId)}>
              <span>
                <b>Room {g.rooms.join(', ')}</b> · {g.guestName}
              </span>
              <span className="muted small">{g.code}</span>
            </button>
          ))}
        </div>
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
