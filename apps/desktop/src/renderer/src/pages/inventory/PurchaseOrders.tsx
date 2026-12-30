import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  formatDate,
  formatQty,
  PO_STATUS_LABELS,
  PO_STATUSES,
  type AuthUser,
  type PoStatus,
  type PurchaseOrderDto,
  type PurchaseOrderSummaryDto,
  type StockItemDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { Money } from '../frontdesk/common';
import { canEditStock, invKey, NumInput, PoBadge, Qty, useInvAction, useStockItems, useSuppliers, validNum, when } from './common';

export function PurchaseOrders({ user }: { user: AuthUser }) {
  const edit = canEditStock(user);
  const [status, setStatus] = useState<'open' | 'all' | PoStatus>('open');
  const orders = useQuery({ queryKey: invKey('pos', status), queryFn: () => get<PurchaseOrderSummaryDto[]>('/purchase-orders', { status }) });
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Purchase orders</h2>
          <div className="muted">Order from suppliers, then receive deliveries into stock — in parts if they come in parts.</div>
        </div>
        {edit && <button className="btn btn-primary" onClick={() => setCreating(true)}>New purchase order</button>}
      </div>
      <div className="inline-form">
        <div className="seg">
          <button className={status === 'open' ? 'on' : ''} onClick={() => setStatus('open')}>Open</button>
          {PO_STATUSES.map((s) => (
            <button key={s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>{PO_STATUS_LABELS[s]}</button>
          ))}
          <button className={status === 'all' ? 'on' : ''} onClick={() => setStatus('all')}>All</button>
        </div>
      </div>
      {orders.data && !orders.data.length ? (
        <div className="placeholder">{status === 'open' ? 'No open purchase orders.' : 'None.'}</div>
      ) : (
        <table className="table clickable">
          <thead>
            <tr>
              <th>Number</th>
              <th>Supplier</th>
              <th>Status</th>
              <th>Created</th>
              <th>Expected</th>
              <th className="right">Lines</th>
              <th className="right">Total</th>
            </tr>
          </thead>
          <tbody>
            {orders.data?.map((p) => (
              <tr key={p.id} onClick={() => setOpen(p.id)} className={p.status === 'cancelled' ? 'inactive' : ''}>
                <td><b>{p.number}</b></td>
                <td>{p.supplierName}</td>
                <td><PoBadge status={p.status} /></td>
                <td>{when(p.createdAt)}</td>
                <td>{p.expectedOn ? formatDate(p.expectedOn) : '—'}</td>
                <td className="right">{p.lineCount}</td>
                <td className="right"><Money value={p.total} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <PoSheet id={open} edit={edit} onClose={() => setOpen(null)} />}
      {creating && <PoEditor onClose={() => setCreating(false)} onSaved={(p) => { setCreating(false); setOpen(p.id); }} />}
    </div>
  );
}

function PoSheet({ id, edit, onClose }: { id: string; edit: boolean; onClose: () => void }) {
  const po = useQuery({ queryKey: invKey('po', id), queryFn: () => get<PurchaseOrderDto>(`/purchase-orders/${id}`) });
  const [mode, setMode] = useState<'view' | 'edit' | 'receive' | 'cancel'>('view');
  const { run, busy, error } = useInvAction(() => setMode('view'));
  const p = po.data;
  if (mode === 'edit' && p) return <PoEditor existing={p} onClose={() => setMode('view')} onSaved={() => setMode('view')} />;
  const receiving = p && (p.status === 'ordered' || p.status === 'partially_received');
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet wide-sheet" onClick={(e) => e.stopPropagation()}>
        {!p ? (
          <p className="muted">{po.error ? errorText(po.error) : 'Loading…'}</p>
        ) : (
          <>
            <div className="page-head">
              <div>
                <h3 style={{ margin: 0 }}>{p.number} <PoBadge status={p.status} /></h3>
                <div className="small muted">
                  {p.supplierName} · created {when(p.createdAt)}{p.createdByName ? ` by ${p.createdByName}` : ''}
                  {p.orderedAt ? ` · ordered ${when(p.orderedAt)}` : ''}
                  {p.expectedOn ? ` · expected ${formatDate(p.expectedOn)}` : ''}
                </div>
              </div>
              <button className="btn btn-ghost" onClick={onClose}>Close</button>
            </div>
            {p.notes && <div className="note">{p.notes}</div>}

            {mode === 'receive' && receiving ? (
              <ReceiveForm po={p} onDone={() => setMode('view')} onCancel={() => setMode('view')} />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="right">Ordered</th>
                    {p.status !== 'draft' && <th className="right">Received</th>}
                    <th className="right">Unit cost</th>
                    <th className="right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {p.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.name}</td>
                      <td className="right"><Qty value={l.quantityOrdered} unit={l.unit} /></td>
                      {p.status !== 'draft' && (
                        <td className={`right ${Number(l.quantityReceived) < Number(l.quantityOrdered) ? 'warn-text' : ''}`}><Qty value={l.quantityReceived} unit={l.unit} /></td>
                      )}
                      <td className="right"><Money value={l.unitCost} /></td>
                      <td className="right"><Money value={l.amount} /></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={p.status !== 'draft' ? 4 : 3}><b>Total</b></td>
                    <td className="right"><b><Money value={p.total} /></b></td>
                  </tr>
                </tfoot>
              </table>
            )}

            {mode === 'cancel' && (
              <CancelForm
                close={p.status === 'partially_received'}
                busy={busy}
                onBack={() => setMode('view')}
                onConfirm={(reason) => void run(() => send('POST', `/purchase-orders/${id}/${p.status === 'partially_received' ? 'close' : 'cancel'}`, { reason }))}
              />
            )}
            {error && <div className="error">{error}</div>}

            {edit && mode === 'view' && (
              <div className="sheet-actions">
                {p.status === 'draft' && <button className="btn" onClick={() => setMode('edit')}>Edit</button>}
                {(p.status === 'draft' || p.status === 'ordered') && <button className="btn btn-danger" onClick={() => setMode('cancel')}>Cancel order…</button>}
                {p.status === 'partially_received' && <button className="btn" onClick={() => setMode('cancel')}>Close short…</button>}
                <div className="spacer" />
                {p.status === 'draft' && <button className="btn btn-primary" disabled={busy} onClick={() => void run(() => send('POST', `/purchase-orders/${id}/order`))}>Mark as ordered</button>}
                {receiving && <button className="btn btn-primary" onClick={() => setMode('receive')}>Receive delivery…</button>}
              </div>
            )}

            {p.receipts.length > 0 && (
              <>
                <h4>Deliveries</h4>
                {p.receipts.map((r) => (
                  <div key={r.at} className="list-row small">
                    <span>{when(r.at)}{r.byName ? ` · ${r.byName}` : ''}</span>
                    <span className="muted">{r.lines.map((l) => `${formatQty(l.quantity)} ${l.unit} ${l.name}${l.unitCost ? ` @ ${Number(l.unitCost).toLocaleString()}` : ''}`).join(', ')}</span>
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CancelForm({ close, busy, onBack, onConfirm }: { close: boolean; busy: boolean; onBack: () => void; onConfirm: (reason: string | null) => void }) {
  const [reason, setReason] = useState('');
  return (
    <div className="pay-form">
      <p className="small" style={{ marginTop: 0 }}>
        {close ? 'Mark this order as done. What has arrived stays in stock; the rest is no longer expected.' : 'Cancel this order. Nothing has been received, so stock does not change.'}
      </p>
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (optional)" />
      <div className="sheet-actions">
        <button className="btn" onClick={onBack}>Back</button>
        <button className={`btn ${close ? 'btn-primary' : 'btn-danger'}`} disabled={busy} onClick={() => onConfirm(reason.trim() || null)}>{close ? 'Close short' : 'Cancel order'}</button>
      </div>
    </div>
  );
}

function ReceiveForm({ po, onDone, onCancel }: { po: PurchaseOrderDto; onDone: () => void; onCancel: () => void }) {
  const [rows, setRows] = useState(
    po.lines.map((l) => ({ lineId: l.id, quantity: String(Math.max(0, Number(l.quantityOrdered) - Number(l.quantityReceived))), unitCost: String(Number(l.unitCost)) })),
  );
  const [note, setNote] = useState('');
  const { run, busy, error } = useInvAction(onDone);
  const set = (n: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((r, k) => (k === n ? { ...r, ...patch } : r)));
  const taking = rows.filter((r) => validNum(r.quantity, { positive: true }));
  const valid = taking.length > 0 && rows.every((r) => r.quantity.trim() === '' || validNum(r.quantity)) && taking.every((r) => validNum(r.unitCost));
  const total = taking.reduce((s, r) => s + Number(r.quantity) * Number(r.unitCost), 0);
  return (
    <div>
      <p className="small muted">Enter what actually arrived and the price on the supplier’s invoice. Leave a line at 0 if it didn’t come.</p>
      <table className="table">
        <thead>
          <tr>
            <th>Item</th>
            <th className="right">Still due</th>
            <th>Arrived</th>
            <th>Unit cost (LKR)</th>
          </tr>
        </thead>
        <tbody>
          {po.lines.map((l, n) => (
            <tr key={l.id}>
              <td>{l.name}</td>
              <td className="right"><Qty value={Math.max(0, Number(l.quantityOrdered) - Number(l.quantityReceived))} unit={l.unit} /></td>
              <td><span className="row"><NumInput value={rows[n].quantity} onChange={(v) => set(n, { quantity: v })} /><span className="small muted">{l.unit}</span></span></td>
              <td><NumInput value={rows[n].unitCost} onChange={(v) => set(n, { unitCost: v })} /></td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}><b>This delivery</b></td>
            <td><b><Money value={total} /></b></td>
          </tr>
        </tfoot>
      </table>
      <input style={{ marginTop: 10 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Invoice or delivery note number (optional)" />
      {error && <div className="error">{error}</div>}
      <div className="sheet-actions">
        <button className="btn" onClick={onCancel}>Back</button>
        <button
          className="btn btn-primary"
          disabled={busy || !valid}
          onClick={() =>
            void run(() =>
              send('POST', `/purchase-orders/${po.id}/receive`, {
                lines: taking.map((r) => ({ lineId: r.lineId, quantity: Number(r.quantity), unitCost: Number(r.unitCost) })),
                note: note.trim() || null,
              }),
            )
          }
        >
          Receive into stock
        </button>
      </div>
    </div>
  );
}

type Line = { stockItemId: string; quantity: string; unitCost: string };

/** Suggested order: enough to get back to twice the reorder level. */
const suggest = (i: StockItemDto) => Math.max(Number(i.reorderLevel) * 2 - Math.max(Number(i.quantityOnHand), 0), Number(i.reorderLevel));

function PoEditor({ existing, onClose, onSaved }: { existing?: PurchaseOrderDto; onClose: () => void; onSaved: (p: PurchaseOrderDto) => void }) {
  const suppliers = useSuppliers();
  const items = useStockItems();
  const [supplierId, setSupplierId] = useState(existing?.supplierId ?? '');
  const [expectedOn, setExpectedOn] = useState(existing?.expectedOn ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [lines, setLines] = useState<Line[]>(existing?.lines.map((l) => ({ stockItemId: l.stockItemId, quantity: String(Number(l.quantityOrdered)), unitCost: String(Number(l.unitCost)) })) ?? []);
  const { run, busy, error } = useInvAction<PurchaseOrderDto>(onSaved);
  const byId = new Map((items.data ?? []).map((i) => [i.id, i]));
  const set = (n: number, patch: Partial<Line>) => setLines(lines.map((l, k) => (k === n ? { ...l, ...patch } : l)));
  const pick = (n: number, stockItemId: string) => set(n, { stockItemId, unitCost: lines[n].unitCost || String(Number(byId.get(stockItemId)?.avgCost ?? 0)) });
  const lowForSupplier = (items.data ?? []).filter((i) => i.belowReorder && i.preferredSupplierId === supplierId && !lines.some((l) => l.stockItemId === i.id));
  const valid = supplierId && lines.length > 0 && lines.every((l) => l.stockItemId && validNum(l.quantity, { positive: true }) && validNum(l.unitCost)) && new Set(lines.map((l) => l.stockItemId)).size === lines.length;
  const total = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitCost) || 0), 0);
  const body = {
    supplierId,
    expectedOn: expectedOn || null,
    notes: notes.trim() || null,
    lines: lines.map((l) => ({ stockItemId: l.stockItemId, quantity: Number(l.quantity), unitCost: Number(l.unitCost) })),
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet wide-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{existing ? `Edit ${existing.number}` : 'New purchase order'}</h3>
        <div className="form-grid">
          <label className="field">
            Supplier
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Choose…</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="field">
            Expected on
            <input type="date" value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} />
          </label>
        </div>
        {suppliers.data && !suppliers.data.length && <div className="note">Add a supplier first, on the Suppliers page.</div>}
        {lowForSupplier.length > 0 && (
          <div className="note row">
            <span>{lowForSupplier.length} low item{lowForSupplier.length === 1 ? '' : 's'} usually come from this supplier.</span>
            <div className="spacer" />
            <button
              className="btn btn-small"
              onClick={() => setLines([...lines.filter((l) => l.stockItemId), ...lowForSupplier.map((i) => ({ stockItemId: i.id, quantity: String(+suggest(i).toFixed(3)), unitCost: String(Number(i.avgCost ?? 0)) }))])}
            >
              Add them
            </button>
          </div>
        )}
        <table className="table" style={{ marginTop: 12 }}>
          <thead>
            <tr>
              <th>Item</th>
              <th>Quantity</th>
              <th>Unit cost (LKR)</th>
              <th className="right">Amount</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, n) => {
              const it = byId.get(l.stockItemId);
              return (
                <tr key={n}>
                  <td>
                    <select value={l.stockItemId} onChange={(e) => pick(n, e.target.value)}>
                      <option value="">Choose…</option>
                      {items.data?.map((i) => <option key={i.id} value={i.id} disabled={lines.some((x, k) => k !== n && x.stockItemId === i.id)}>{i.name}{i.belowReorder ? ' (low)' : ''}</option>)}
                    </select>
                    {it && <div className="small muted">On hand {formatQty(it.quantityOnHand)} {it.unit}</div>}
                  </td>
                  <td><span className="row"><NumInput value={l.quantity} onChange={(v) => set(n, { quantity: v })} /><span className="small muted">{it?.unit ?? ''}</span></span></td>
                  <td><NumInput value={l.unitCost} onChange={(v) => set(n, { unitCost: v })} /></td>
                  <td className="right"><Money value={(Number(l.quantity) || 0) * (Number(l.unitCost) || 0)} /></td>
                  <td className="right"><button className="icon-btn" onClick={() => setLines(lines.filter((_, k) => k !== n))}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}><b>Total</b></td>
              <td className="right"><b><Money value={total} /></b></td>
              <td />
            </tr>
          </tfoot>
        </table>
        <button className="btn btn-small" style={{ marginTop: 10 }} onClick={() => setLines([...lines, { stockItemId: '', quantity: '', unitCost: '' }])}>+ Line</button>
        <label className="field" style={{ marginTop: 12 }}>
          Notes for the supplier
          <textarea className="textarea" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !valid} onClick={() => void run(() => (existing ? send<PurchaseOrderDto>('PATCH', `/purchase-orders/${existing.id}`, body) : send<PurchaseOrderDto>('POST', '/purchase-orders', body)))}>
            {existing ? 'Save' : 'Save draft'}
          </button>
        </div>
      </div>
    </div>
  );
}
