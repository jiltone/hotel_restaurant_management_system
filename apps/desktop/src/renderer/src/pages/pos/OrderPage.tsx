import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  ACTIVE_ORDER_STATUSES,
  formatMoney,
  ORDER_TYPE_LABELS,
  stationLabel,
  type AuthUser,
  type BillDto,
  type MenuItemDto,
  type OrderDto,
  type OrderItemDto,
  type OrderSummaryDto,
  type TableStatusDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { Money } from '../frontdesk/common';
import { BillView } from './BillView';
import { ago, BillBadge, KotBadge, MenuPhoto, OrderBadge, posKey, useMenu, useTick } from './common';

const isManager = (u: AuthUser) => u.role === 'owner' || u.role === 'manager';

export function OrderPage({ user }: { user: AuthUser }) {
  useTick();
  const nav = useNav();
  const qc = useQueryClient();
  const id = nav.params.id;
  const order = useQuery({ queryKey: posKey('order', id), queryFn: () => get<OrderDto>(`/orders/${id}`), enabled: !!id });
  const menu = useMenu();
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState<MenuItemDto | null>(null);
  const [billing, setBilling] = useState(false);
  const [viewBill, setViewBill] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [voiding, setVoiding] = useState<OrderItemDto | 'order' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = (o: OrderDto) => {
    qc.setQueryData(posKey('order', id), o);
    void qc.invalidateQueries({ queryKey: ['pos'], predicate: (q) => q.queryKey[1] !== 'order' && q.queryKey[1] !== 'menu' });
    setError(null);
  };
  const run = useMutation({
    mutationFn: (fn: () => Promise<OrderDto>) => fn(),
    onSuccess: done,
    onError: (e) => setError(errorText(e)),
  });

  const o = order.data;
  const editable = !!o && ACTIVE_ORDER_STATUSES.includes(o.status);
  const cats = menu.data?.categories ?? [];
  const activeCat = category ?? cats[0]?.id ?? null;
  const items = useMemo(() => {
    const all = menu.data?.items ?? [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((i) => i.name.toLowerCase().includes(q)) : all.filter((i) => i.categoryId === activeCat);
  }, [menu.data, search, activeCat]);

  if (!id) return <p className="muted">No order selected.</p>;
  if (order.isLoading) return <p className="muted">Loading…</p>;
  if (order.error || !o) return <div className="error">{errorText(order.error)}</div>;

  const add = (lines: { menuItemId: string; quantity: number; modifierIds: string[]; notes?: string | null }[]) =>
    run.mutate(() => send<OrderDto>('POST', `/orders/${o.id}/items`, { items: lines }));
  const tap = (item: MenuItemDto) => {
    if (!editable || !item.isAvailable) return;
    if (item.modifiers.length) setPicking(item);
    else add([{ menuItemId: item.id, quantity: 1, modifierIds: [] }]);
  };
  const live = o.items.filter((i) => !i.voidedAt);
  const unsent = live.filter((i) => !i.kotId);
  const readyKots = o.kots.filter((k) => k.status === 'ready');
  const where = o.table ? `Table ${o.table.label}` : o.reservation ? `Room ${o.reservation.rooms.join(', ')}` : ORDER_TYPE_LABELS[o.type];

  return (
    <div className="pos-layout">
      {/* ── Menu ── */}
      <section className="menu-pane">
        <div className="row wrap">
          <button className="btn btn-small" onClick={() => nav.go('pos')}>‹ Floor</button>
          <input className="menu-search" placeholder="Search the menu" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {!search && (
          <div className="seg cat-pills">
            {cats.map((c) => (
              <button key={c.id} className={c.id === activeCat ? 'on' : ''} onClick={() => setCategory(c.id)}>
                {c.name}
              </button>
            ))}
          </div>
        )}
        {menu.data && !menu.data.items.length && <div className="placeholder">The menu is empty. An owner or manager can add items under Admin → Menu &amp; tables.</div>}
        <div className="item-grid">
          {items.map((i) => (
            <button key={i.id} className={`item-tile ${i.isAvailable ? '' : 'sold-out'} ${i.imageVersion ? 'has-photo' : ''}`} disabled={!editable || !i.isAvailable} onClick={() => tap(i)}>
              {i.imageVersion && <MenuPhoto item={i} className="tile-photo" />}
              <span className="item-name">{i.name}</span>
              <span className="item-price">{i.isAvailable ? formatMoney(i.price) : 'Sold out'}</span>
              {i.modifiers.length > 0 && <span className="item-mods">options</span>}
            </button>
          ))}
        </div>
      </section>

      {/* ── Ticket ── */}
      <section className="ticket">
        <div className="ticket-head">
          <div>
            <div className="ticket-title">
              #{o.number} · {where}
            </div>
            <div className="small muted">
              {ORDER_TYPE_LABELS[o.type]}
              {o.covers ? ` · ${o.covers} guests` : ''}
              {o.reservation ? ` · ${o.reservation.guestName}` : ''}
              {o.waiter ? ` · ${o.waiter.name}` : ''} · opened {ago(o.createdAt)}
            </div>
          </div>
          <OrderBadge status={o.status} />
        </div>
        {error && <div className="error">{error}</div>}
        {readyKots.length > 0 && (
          <div className="ready-bar">
            {readyKots.map((k) => (
              <span key={k.id} className="row">
                <b>{stationLabel(k.station)} ready</b>
                <button className="btn btn-small btn-primary" onClick={() => run.mutate(async () => (await send('PATCH', `/kots/${k.id}`, { status: 'served' }), get<OrderDto>(`/orders/${o.id}`)))}>
                  Mark served
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="ticket-lines">
          {!o.items.length && <p className="muted center-text">Tap menu items to add them.</p>}
          {o.items.map((i) => (
            <div key={i.id} className={`ticket-line ${i.voidedAt ? 'voided' : ''}`}>
              <span className="ticket-qty">{i.quantity}×</span>
              <div className="ticket-name">
                {i.name}
                {i.modifiers.length > 0 && <div className="small muted">+ {i.modifiers.map((m) => m.name).join(', ')}</div>}
                {i.notes && <div className="small note-text">“{i.notes}”</div>}
                {i.voidedAt && <div className="small warn-text">Void: {i.voidReason}</div>}
              </div>
              <div className="ticket-right">
                <Money value={i.amount} />
                <div className="row">
                  {!i.voidedAt && <KotBadge status={i.kotStatus} />}
                  {i.billedQuantity > 0 && !i.voidedAt && <span className="badge">billed {i.billedQuantity}</span>}
                  {editable && !i.voidedAt && i.billedQuantity === 0 && (!i.kotId || isManager(user)) && (
                    <button
                      className="icon-btn"
                      title={i.kotId ? 'Void (sent to kitchen)' : 'Remove'}
                      onClick={() => (i.kotId ? setVoiding(i) : run.mutate(() => send<OrderDto>('POST', `/orders/${o.id}/items/${i.id}/void`, {})))}
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

        {o.notes && <div className="note">Note: {o.notes}</div>}
        {o.bills.length > 0 && (
          <div className="ticket-bills">
            {o.bills.map((b) => (
              <button key={b.id} className="list-row as-button" onClick={() => setViewBill(b.id)}>
                <span>
                  Bill <b>{b.number}</b>
                </span>
                <span className="row">
                  <BillBadge status={b.status} />
                  <Money value={b.total} />
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="ticket-foot">
          <div className="ticket-total">
            <span>Total</span>
            <Money value={o.total} />
          </div>
          {Number(o.unbilledTotal) > 0 && o.bills.length > 0 && (
            <div className="small muted right">
              Not yet billed: <Money value={o.unbilledTotal} />
            </div>
          )}
          {editable && (
            <>
              <button className="btn btn-primary btn-big" disabled={!unsent.length || run.isPending} onClick={() => run.mutate(async () => (await send<{ order: OrderDto }>('POST', `/orders/${o.id}/send`)).order)}>
                Send to kitchen{unsent.length ? ` (${unsent.reduce((s, i) => s + i.quantity, 0)})` : ''}
              </button>
              <div className="row wrap">
                <button className="btn" disabled={Number(o.unbilledTotal) <= 0} onClick={() => setBilling(true)}>
                  Bill…
                </button>
                {o.type === 'dine_in' && (
                  <button className="btn" onClick={() => setMoving(true)}>
                    Move table
                  </button>
                )}
                <NotesButton order={o} onSave={(notes) => run.mutate(() => send<OrderDto>('PATCH', `/orders/${o.id}`, { notes }))} />
                {(!live.some((i) => i.kotId) || isManager(user)) && !o.bills.some((b) => b.status !== 'void') && (
                  <button className="btn btn-ghost btn-danger" onClick={() => (live.some((i) => i.kotId) ? setVoiding('order') : run.mutate(() => send<OrderDto>('POST', `/orders/${o.id}/void`, {})))}>
                    Cancel order
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      {picking && (
        <ItemDialog
          item={picking}
          onClose={() => setPicking(null)}
          onAdd={(line) => {
            setPicking(null);
            add([line]);
          }}
        />
      )}
      {voiding && (
        <ReasonDialog
          title={voiding === 'order' ? `Cancel order #${o.number}` : `Void ${voiding.quantity}× ${voiding.name}`}
          hint="This was already sent to the kitchen. The reason is kept in the audit log."
          onClose={() => setVoiding(null)}
          onConfirm={(reason) => {
            const target = voiding;
            setVoiding(null);
            run.mutate(() =>
              target === 'order' ? send<OrderDto>('POST', `/orders/${o.id}/void`, { reason }) : send<OrderDto>('POST', `/orders/${o.id}/items/${target.id}/void`, { reason }),
            );
          }}
        />
      )}
      {moving && (
        <MoveDialog
          order={o}
          onClose={() => setMoving(false)}
          onMove={(tableId) => {
            setMoving(false);
            run.mutate(() => send<OrderDto>('POST', `/orders/${o.id}/transfer`, { tableId }));
          }}
        />
      )}
      {billing && (
        <NewBillDialog
          order={o}
          onClose={() => setBilling(false)}
          onCreated={(b) => {
            setBilling(false);
            setViewBill(b.id);
            void qc.invalidateQueries({ queryKey: ['pos'] });
          }}
        />
      )}
      {viewBill && <BillView billId={viewBill} user={user} defaultReservationId={o.reservation?.id} onClose={() => setViewBill(null)} />}
    </div>
  );
}

function NotesButton({ order, onSave }: { order: OrderDto; onSave: (notes: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(order.notes ?? '');
  if (!open) return <button className="btn" onClick={() => setOpen(true)}>Note</button>;
  return (
    <div className="overlay" onClick={() => setOpen(false)}>
      <div className="sheet small-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Order note</h3>
        <textarea className="textarea" rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Allergies, timing, guest name for takeaway…" />
        <div className="sheet-actions">
          <button className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button className="btn btn-primary" onClick={() => (setOpen(false), onSave(text.trim() || null))}>Save</button>
        </div>
      </div>
    </div>
  );
}

function ItemDialog({ item, onClose, onAdd }: { item: MenuItemDto; onClose: () => void; onAdd: (line: { menuItemId: string; quantity: number; modifierIds: string[]; notes: string | null }) => void }) {
  const [qty, setQty] = useState(1);
  const [mods, setMods] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const unit = Number(item.price) + item.modifiers.filter((m) => mods.includes(m.id)).reduce((s, m) => s + Number(m.priceDelta), 0);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet small-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{item.name}</h3>
        <div className="form-grid one">
          {item.modifiers.map((m) => (
            <label key={m.id} className="check-row">
              <input type="checkbox" checked={mods.includes(m.id)} onChange={(e) => setMods((xs) => (e.target.checked ? [...xs, m.id] : xs.filter((x) => x !== m.id)))} />
              <span className="spacer">{m.name}</span>
              {Number(m.priceDelta) !== 0 && <span className="muted">{Number(m.priceDelta) > 0 ? '+' : ''}{formatMoney(m.priceDelta)}</span>}
            </label>
          ))}
          <input placeholder="Note for the kitchen (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="row">
            <div className="stepper">
              <button type="button" className="btn" onClick={() => setQty((q) => Math.max(1, q - 1))}>−</button>
              <span className="stepper-value">{qty}</span>
              <button type="button" className="btn" onClick={() => setQty((q) => Math.min(99, q + 1))}>+</button>
            </div>
            <div className="spacer" />
            <b>
              <Money value={unit * qty} />
            </b>
          </div>
        </div>
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" autoFocus onClick={() => onAdd({ menuItemId: item.id, quantity: qty, modifierIds: mods, notes: notes.trim() || null })}>
            Add to order
          </button>
        </div>
      </div>
    </div>
  );
}

export function ReasonDialog({ title, hint, confirm = 'Void', onClose, onConfirm }: { title: string; hint?: string; confirm?: string; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet small-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {hint && <p className="muted small">{hint}</p>}
        <input autoFocus placeholder="Reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Back</button>
          <button className="btn btn-primary btn-danger" disabled={reason.trim().length < 3} onClick={() => onConfirm(reason.trim())}>
            {confirm}
          </button>
        </div>
      </div>
    </div>
  );
}

function MoveDialog({ order, onClose, onMove }: { order: OrderDto; onClose: () => void; onMove: (tableId: string) => void }) {
  const tables = useQuery({ queryKey: posKey('tables-status'), queryFn: () => get<TableStatusDto[]>('/tables/status') });
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Move #{order.number} to…</h3>
        <div className="table-board compact">
          {tables.data
            ?.filter((t) => t.id !== order.table?.id)
            .map((t) => (
              <button key={t.id} className={`table-tile ${t.orders.length ? 'busy' : 'free'}`} onClick={() => onMove(t.id)}>
                <div className="table-label">{t.label}</div>
                <div className="small muted">{t.orders.length ? `${t.orders.length} order(s)` : 'free'}</div>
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

function NewBillDialog({ order, onClose, onCreated }: { order: OrderDto; onClose: () => void; onCreated: (b: BillDto) => void }) {
  const [mode, setMode] = useState<'all' | 'split' | 'merge'>('all');
  const [qty, setQty] = useState<Record<string, number>>({});
  const [merge, setMerge] = useState<string[]>([]);
  const [discount, setDiscount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const others = useQuery({ queryKey: posKey('orders', 'active'), queryFn: () => get<OrderSummaryDto[]>('/orders', { status: 'active' }), enabled: mode === 'merge' });
  const billable = order.items.filter((i) => !i.voidedAt && i.quantity > i.billedQuantity);

  const create = useMutation({
    mutationFn: () => {
      const d = Number(discount) || 0;
      const base = { discount: d, discountReason: d ? reason.trim() : null };
      if (mode === 'split')
        return send<BillDto>('POST', '/bills', { ...base, lines: Object.entries(qty).filter(([, q]) => q > 0).map(([orderItemId, quantity]) => ({ orderItemId, quantity })) });
      return send<BillDto>('POST', '/bills', { ...base, orderIds: [order.id, ...(mode === 'merge' ? merge : [])] });
    },
    onSuccess: onCreated,
    onError: (e) => setError(errorText(e)),
  });

  const splitTotal = billable.reduce((s, i) => s + (qty[i.id] ?? 0) * Number(i.unitPrice), 0);
  const subtotal = mode === 'split' ? splitTotal : Number(order.unbilledTotal);

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <h3>New bill for #{order.number}</h3>
        <div className="seg">
          <button className={mode === 'all' ? 'on' : ''} onClick={() => setMode('all')}>Whole order</button>
          <button className={mode === 'split' ? 'on' : ''} onClick={() => setMode('split')}>Split</button>
          <button className={mode === 'merge' ? 'on' : ''} onClick={() => setMode('merge')}>Merge tables</button>
        </div>

        {mode === 'split' && (
          <div className="panel flat">
            <p className="small muted">Choose what goes on this bill. Bill the rest afterwards.</p>
            {billable.map((i) => {
              const left = i.quantity - i.billedQuantity;
              const q = qty[i.id] ?? 0;
              return (
                <div key={i.id} className="list-row">
                  <span>
                    {i.name} <span className="muted small">({left} left · {formatMoney(i.unitPrice)} each)</span>
                  </span>
                  <div className="stepper">
                    <button type="button" className="btn btn-small" onClick={() => setQty({ ...qty, [i.id]: Math.max(0, q - 1) })}>−</button>
                    <span className="stepper-value">{q}</span>
                    <button type="button" className="btn btn-small" onClick={() => setQty({ ...qty, [i.id]: Math.min(left, q + 1) })}>+</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {mode === 'merge' && (
          <div className="panel flat">
            <p className="small muted">Add other open orders to one bill (everything not yet billed on them).</p>
            {others.data
              ?.filter((x) => x.id !== order.id)
              .map((x) => (
                <label key={x.id} className="list-row check-row">
                  <input type="checkbox" checked={merge.includes(x.id)} onChange={(e) => setMerge((m) => (e.target.checked ? [...m, x.id] : m.filter((y) => y !== x.id)))} />
                  <span className="spacer">
                    #{x.number} · {x.table ? `Table ${x.table.label}` : ORDER_TYPE_LABELS[x.type]}
                  </span>
                  <Money value={x.total} />
                </label>
              ))}
            {others.data && others.data.length <= 1 && <p className="muted">No other open orders.</p>}
          </div>
        )}

        <div className="form-grid">
          <label className="field">
            Discount (LKR)
            <input className="num-input" type="number" min={0} value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
          </label>
          {Number(discount) > 0 && (
            <label className="field">
              Reason
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. regular guest" />
            </label>
          )}
        </div>
        {mode !== 'merge' && (
          <p className="muted small">
            Food &amp; drink <Money value={subtotal} />
            {Number(discount) > 0 && (
              <>
                {' '}
                − <Money value={discount} />
              </>
            )}{' '}
            — service charge and taxes are added on the bill.
          </p>
        )}
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            disabled={create.isPending || (mode === 'split' && splitTotal <= 0 && !Object.values(qty).some((q) => q > 0)) || (Number(discount) > 0 && reason.trim().length < 1)}
            onClick={() => create.mutate()}
          >
            Create bill
          </button>
        </div>
      </div>
    </div>
  );
}
