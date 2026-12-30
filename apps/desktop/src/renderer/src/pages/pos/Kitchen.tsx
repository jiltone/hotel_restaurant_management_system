import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { can, ORDER_TYPE_LABELS, stationLabel, type AuthUser, type KotDto, type MenuItemDto } from '@tev/shared';
import { errorText, get, send } from '../../api';
import { clock, minutesSince, posKey, printKot, useMenu, useTick } from './common';
import { PrintersDialog } from './PrintersDialog';

/** Kitchen display: open tickets by station, colour-coded by age. */
export function Kitchen({ user }: { user: AuthUser }) {
  useTick(15_000);
  const qc = useQueryClient();
  const menu = useMenu();
  const [station, setStation] = useState<string>('');
  const [showDone, setShowDone] = useState(false);
  const [soldOut, setSoldOut] = useState(false);
  const [printers, setPrinters] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kots = useQuery({
    queryKey: posKey('kots', station, showDone),
    queryFn: () => get<KotDto[]>('/kots', { station: station || undefined, status: showDone ? 'served' : 'new,preparing,ready' }),
    refetchInterval: 60_000,
  });
  const cook = can(user.role, 'kots', 'write');

  const move = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'preparing' | 'ready' | 'served' }) => send<KotDto>('PATCH', `/kots/${id}`, { status }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: posKey('kots') });
    },
    onError: (e) => setError(errorText(e)),
  });

  const stations = [...new Set((menu.data?.categories ?? []).map((c) => c.kitchenStation))];
  const list = [...(kots.data ?? [])].sort((a, b) => (showDone ? b.createdAt.localeCompare(a.createdAt) : a.createdAt.localeCompare(b.createdAt)));

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Kitchen display</h2>
          <div className="muted">{showDone ? 'Served in the last 24 hours' : `${list.length} open ticket${list.length === 1 ? '' : 's'}`}</div>
        </div>
        <div className="row">
          <div className="seg">
            <button className={station === '' ? 'on' : ''} onClick={() => setStation('')}>All</button>
            {stations.map((s) => (
              <button key={s} className={station === s ? 'on' : ''} onClick={() => setStation(s)}>{stationLabel(s)}</button>
            ))}
          </div>
          <button className={`btn ${showDone ? 'btn-primary' : ''}`} onClick={() => setShowDone((v) => !v)}>Served</button>
          <button className="btn" onClick={() => setSoldOut(true)}>Sold out…</button>
          <button className="btn" onClick={() => setPrinters(true)}>Printers…</button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {kots.data && !list.length && <div className="placeholder center-text">{showDone ? 'Nothing served yet today.' : 'No open tickets. New orders appear here as soon as they are sent.'}</div>}

      <div className="kds-grid">
        {list.map((k) => {
          const age = minutesSince(k.createdAt);
          const tone = k.status === 'ready' ? 'ready' : age >= 20 ? 'late' : age >= 10 ? 'warn' : 'ok';
          return (
            <div key={k.id} className={`kot-card tone-${tone}`}>
              <div className="kot-head">
                <div>
                  <div className="kot-where">{k.tableLabel ? `Table ${k.tableLabel}` : (k.roomLabel ?? ORDER_TYPE_LABELS[k.orderType])}</div>
                  <div className="small">
                    #{k.orderNumber} · {stationLabel(k.station)}
                    {k.covers ? ` · ${k.covers} pax` : ''}
                    {k.waiterName ? ` · ${k.waiterName}` : ''}
                  </div>
                </div>
                <div className="kot-age">
                  {showDone ? clock(k.createdAt) : `${age}′`}
                  <div className="small">{k.status}</div>
                </div>
              </div>
              <ul className="kot-items">
                {k.items.map((i) => (
                  <li key={i.id} className={i.voided ? 'voided' : ''}>
                    <b>{i.quantity}×</b> {i.name}
                    {i.modifiers.length > 0 && <div className="kot-mod">+ {i.modifiers.join(', ')}</div>}
                    {i.notes && <div className="kot-note">“{i.notes}”</div>}
                  </li>
                ))}
              </ul>
              {k.orderNotes && <div className="kot-note">{k.orderNotes}</div>}
              {!showDone && (
                <div className="kot-actions">
                  {cook && k.status === 'new' && <button className="btn" disabled={move.isPending} onClick={() => move.mutate({ id: k.id, status: 'preparing' })}>Start</button>}
                  {cook && (k.status === 'new' || k.status === 'preparing') && (
                    <button className="btn btn-primary" disabled={move.isPending} onClick={() => move.mutate({ id: k.id, status: 'ready' })}>Ready</button>
                  )}
                  {k.status === 'ready' && <button className="btn btn-primary" disabled={move.isPending} onClick={() => move.mutate({ id: k.id, status: 'served' })}>Served</button>}
                  <div className="spacer" />
                  <button className="btn btn-ghost btn-small" title="Print ticket" onClick={() => void printKot(k).catch((e) => setError(errorText(e)))}>
                    {k.printedAt ? 'Reprint' : 'Print'}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {soldOut && <SoldOutDialog items={menu.data?.items ?? []} onClose={() => setSoldOut(false)} />}
      {printers && <PrintersDialog onClose={() => setPrinters(false)} />}
    </div>
  );
}

function SoldOutDialog({ items, onClose }: { items: MenuItemDto[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const toggle = useMutation({
    mutationFn: (i: MenuItemDto) => send<MenuItemDto>('PATCH', `/menu/items/${i.id}/availability`, { isAvailable: !i.isAvailable }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: posKey('menu') }),
    onError: (e) => setError(errorText(e)),
  });
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => Number(a.isAvailable) - Number(b.isAvailable) || a.name.localeCompare(b.name));
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Sold out items</h3>
        <p className="muted small">Sold-out items can't be ordered until you switch them back on.</p>
        <input autoFocus placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        {error && <div className="error">{error}</div>}
        <div className="panel flat scroll-list">
          {shown.map((i) => (
            <label key={i.id} className="list-row check-row">
              <span className="spacer">{i.name}</span>
              <span className={i.isAvailable ? 'muted small' : 'warn-text small'}>{i.isAvailable ? 'Available' : 'Sold out'}</span>
              <input type="checkbox" checked={!i.isAvailable} disabled={toggle.isPending} onChange={() => toggle.mutate(i)} />
            </label>
          ))}
        </div>
        <div className="sheet-actions">
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
