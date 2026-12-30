import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import {
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABELS,
  STOCK_UNITS,
  type AuthUser,
  type ManualMovementKind,
  type StockCategory,
  type StockItemDetailDto,
  type StockItemDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { Money } from '../frontdesk/common';
import { canEditStock, invKey, MovementBadge, NumInput, Qty, useInvAction, useStockItems, useSuppliers, validNum, when } from './common';

/** Stock list with low-stock highlighting; click an item for its history and movements. */
export function Stock({ user }: { user: AuthUser }) {
  const nav = useNav();
  const edit = canEditStock(user);
  const [showArchived, setShowArchived] = useState(false);
  const items = useStockItems(showArchived);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | StockCategory>('all');
  const [lowOnly, setLowOnly] = useState(nav.params.low === '1');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const all = items.data ?? [];
  const live = all.filter((i) => !i.archivedAt);
  const low = live.filter((i) => i.belowReorder);
  const value = live.reduce((s, i) => s + Number(i.value), 0);
  const q = search.trim().toLowerCase();
  const shown = all.filter((i) => (category === 'all' || i.category === category) && (!lowOnly || i.belowReorder) && (!q || i.name.toLowerCase().includes(q)));

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Stock</h2>
          <div className="muted">On hand is kept from purchases, kitchen use, wastage and counts.</div>
        </div>
        {edit && (
          <div className="row">
            <button className="btn" onClick={() => nav.go('stock-count-new')}>Count stock…</button>
            <button className="btn btn-primary" onClick={() => setAdding(true)}>New item</button>
          </div>
        )}
      </div>

      <div className="cards">
        <div className="card">
          <div className="card-label">Items</div>
          <div className="card-value">{live.length}</div>
        </div>
        <div className="card">
          <div className="card-label">Stock value (at average cost)</div>
          <div className="card-value"><Money value={value} /></div>
        </div>
        <button className="card as-button" onClick={() => setLowOnly(!lowOnly)} title="Show only low items">
          <div className="card-label">Low stock</div>
          <div className={`card-value ${low.length ? 'warn' : ''}`}>{low.length}</div>
        </button>
      </div>

      <div className="inline-form">
        <input placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="seg">
          <button className={category === 'all' ? 'on' : ''} onClick={() => setCategory('all')}>All</button>
          {STOCK_CATEGORIES.map((c) => (
            <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>{STOCK_CATEGORY_LABELS[c]}</button>
          ))}
        </div>
        <label className="check-row"><input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} /> Low only</label>
        <label className="check-row"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archived</label>
      </div>

      {items.data && !all.length ? (
        <div className="placeholder">No stock items yet. {edit ? 'Add what you keep — rice, oil, drinks, soap — with “New item”.' : ''}</div>
      ) : (
        <table className="table clickable">
          <thead>
            <tr>
              <th>Item</th>
              <th>Category</th>
              <th className="right">On hand</th>
              <th className="right">Reorder at</th>
              <th className="right">Avg cost</th>
              <th className="right">Value</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id} onClick={() => setOpen(i.id)} className={i.archivedAt ? 'inactive' : i.belowReorder ? 'low-row' : ''}>
                <td>
                  <b>{i.name}</b>
                  {i.preferredSupplierName && <div className="small muted">{i.preferredSupplierName}</div>}
                </td>
                <td>{STOCK_CATEGORY_LABELS[i.category]}</td>
                <td className="right"><Qty value={i.quantityOnHand} unit={i.unit} /></td>
                <td className="right">{Number(i.reorderLevel) > 0 ? <Qty value={i.reorderLevel} unit={i.unit} /> : '—'}</td>
                <td className="right">{i.avgCost ? <Money value={i.avgCost} /> : '—'}</td>
                <td className="right"><Money value={i.value} /></td>
                <td>
                  {i.archivedAt ? <span className="badge">archived</span> : i.belowReorder ? <span className="badge stock-low">low</span> : Number(i.quantityOnHand) < 0 ? <span className="badge stock-low">negative</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {items.data && all.length > 0 && !shown.length && <p className="muted">Nothing matches.</p>}

      {open && <StockItemSheet id={open} user={user} onClose={() => setOpen(null)} />}
      {adding && <NewItemDialog onClose={() => setAdding(false)} onCreated={(i) => { setAdding(false); setOpen(i.id); }} />}
    </div>
  );
}

const MOVE_KINDS: { kind: ManualMovementKind; label: string }[] = [
  { kind: 'wastage', label: 'Wastage' },
  { kind: 'housekeeping_use', label: 'Housekeeping use' },
  { kind: 'purchase', label: 'Bought (no PO)' },
  { kind: 'adjustment', label: 'Adjustment' },
];

function StockItemSheet({ id, user, onClose }: { id: string; user: AuthUser; onClose: () => void }) {
  const edit = canEditStock(user);
  const item = useQuery({ queryKey: invKey('item', id), queryFn: () => get<StockItemDetailDto>(`/stock-items/${id}`) });
  const [panel, setPanel] = useState<'record' | 'details' | null>(edit ? 'record' : null);
  const i = item.data;
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet wide-sheet" onClick={(e) => e.stopPropagation()}>
        {!i ? (
          <p className="muted">{item.error ? errorText(item.error) : 'Loading…'}</p>
        ) : (
          <>
            <div className="page-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  {i.name} {i.belowReorder && <span className="badge stock-low">low</span>} {i.archivedAt && <span className="badge">archived</span>}
                </h3>
                <div className="small muted">
                  {STOCK_CATEGORY_LABELS[i.category]} · counted in {i.unit}
                  {i.preferredSupplierName ? ` · from ${i.preferredSupplierName}` : ''}
                </div>
              </div>
              <button className="btn btn-ghost" onClick={onClose}>Close</button>
            </div>

            <div className="stat-row">
              <div><div className="card-label">On hand</div><div className="stat"><Qty value={i.quantityOnHand} unit={i.unit} /></div></div>
              <div><div className="card-label">Reorder at</div><div className="stat">{Number(i.reorderLevel) > 0 ? <Qty value={i.reorderLevel} unit={i.unit} /> : '—'}</div></div>
              <div><div className="card-label">Average cost</div><div className="stat">{i.avgCost ? <><Money value={i.avgCost} /> <span className="small muted">/ {i.unit}</span></> : '—'}</div></div>
              <div><div className="card-label">Value</div><div className="stat"><Money value={i.value} /></div></div>
            </div>

            {edit && !i.archivedAt && (
              <div className="seg" style={{ marginTop: 14 }}>
                <button className={panel === 'record' ? 'on' : ''} onClick={() => setPanel('record')}>Record movement</button>
                <button className={panel === 'details' ? 'on' : ''} onClick={() => setPanel('details')}>Edit details</button>
              </div>
            )}
            {edit && !i.archivedAt && panel === 'record' && <MovementForm item={i} />}
            {edit && (panel === 'details' || i.archivedAt) && <DetailsForm key={i.id + i.archivedAt} item={i} />}

            {i.recipes.length > 0 && (
              <p className="small muted" style={{ marginTop: 14 }}>
                Used in: {i.recipes.map((r) => `${r.menuItemName} (${Number(r.quantity)} ${i.unit})`).join(', ')}
              </p>
            )}

            <h4>History</h4>
            {!i.movements.length ? (
              <p className="muted">No movements yet.</p>
            ) : (
              <div className="scroll-list">
                <table className="table">
                  <thead>
                    <tr>
                      <th>When</th>
                      <th>What</th>
                      <th className="right">Change</th>
                      <th className="right">Cost / {i.unit}</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {i.movements.map((m) => (
                      <tr key={m.id}>
                        <td className="nowrap">{when(m.createdAt)}</td>
                        <td><MovementBadge kind={m.kind} /></td>
                        <td className="right"><Qty value={m.delta} signed /></td>
                        <td className="right">{m.unitCost ? <Money value={m.unitCost} /> : '—'}</td>
                        <td className="small">
                          {[m.source, m.reason].filter(Boolean).join(' · ')}
                          {m.createdByName && <span className="muted"> · {m.createdByName}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function MovementForm({ item }: { item: StockItemDetailDto }) {
  const [kind, setKind] = useState<ManualMovementKind>('wastage');
  const [quantity, setQuantity] = useState('');
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [unitCost, setUnitCost] = useState(item.avgCost ?? '');
  const [reason, setReason] = useState('');
  const { run, busy, error } = useInvAction();
  const needsReason = kind === 'wastage' || kind === 'adjustment';
  const out = kind === 'wastage' || kind === 'housekeeping_use' || (kind === 'adjustment' && direction === 'out');
  const ok = validNum(quantity, { positive: true }) && (kind !== 'purchase' || validNum(unitCost)) && (!needsReason || reason.trim().length >= 3);
  const after = Number(item.quantityOnHand) + (out ? -1 : 1) * (Number(quantity) || 0);

  const submit = () =>
    void run(() =>
      send('POST', `/stock-items/${item.id}/movements`, {
        kind,
        quantity: Number(quantity),
        ...(kind === 'adjustment' ? { direction } : {}),
        ...(kind === 'purchase' ? { unitCost: Number(unitCost) } : {}),
        reason: reason.trim() || null,
      }),
    ).then((done) => {
      if (done) {
        setQuantity('');
        setReason('');
      }
    });

  return (
    <div className="pay-form">
      <div className="seg">
        {MOVE_KINDS.map((k) => (
          <button key={k.kind} className={kind === k.kind ? 'on' : ''} onClick={() => setKind(k.kind)}>{k.label}</button>
        ))}
      </div>
      <div className="form-grid" style={{ marginTop: 10 }}>
        {kind === 'adjustment' && (
          <label className="field">
            Direction
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')}>
              <option value="out">Remove stock</option>
              <option value="in">Add stock</option>
            </select>
          </label>
        )}
        <label className="field">
          Quantity ({item.unit})
          <NumInput className="" value={quantity} onChange={setQuantity} autoFocus />
        </label>
        {kind === 'purchase' && (
          <label className="field">
            Cost per {item.unit} (LKR)
            <NumInput className="" value={unitCost} onChange={setUnitCost} />
          </label>
        )}
        <label className="field wide">
          {needsReason ? 'Reason' : 'Note (optional)'}
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder={kind === 'wastage' ? 'e.g. spoiled, dropped, expired' : kind === 'housekeeping_use' ? 'e.g. Cabana 2 restock' : kind === 'purchase' ? 'e.g. Ella market, receipt 112' : 'e.g. found extra bag'} />
        </label>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <span className="small muted">
          {quantity && validNum(quantity, { positive: true }) ? <>On hand after: <Qty value={after} unit={item.unit} /></> : kind === 'purchase' ? 'For goods bought without a purchase order, e.g. at the market.' : ''}
        </span>
        <div className="spacer" />
        <button className="btn btn-primary btn-small" disabled={busy || !ok} onClick={submit}>Record</button>
      </div>
    </div>
  );
}

function DetailsForm({ item }: { item: StockItemDto }) {
  const suppliers = useSuppliers();
  const [name, setName] = useState(item.name);
  const [category, setCategory] = useState<StockCategory>(item.category);
  const [reorderLevel, setReorderLevel] = useState(String(Number(item.reorderLevel)));
  const [supplierId, setSupplierId] = useState(item.preferredSupplierId ?? '');
  const { run, busy, error } = useInvAction();
  const save = () =>
    void run(() => send('PATCH', `/stock-items/${item.id}`, { name: name.trim(), category, reorderLevel: Number(reorderLevel), preferredSupplierId: supplierId || null }));
  return (
    <div className="pay-form">
      {!item.archivedAt && (
        <div className="form-grid">
          <label className="field">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value as StockCategory)}>
              {STOCK_CATEGORIES.map((c) => <option key={c} value={c}>{STOCK_CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="field">
            Reorder at ({item.unit})
            <NumInput className="" value={reorderLevel} onChange={setReorderLevel} />
          </label>
          <label className="field">
            Usual supplier
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">—</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      )}
      {error && <div className="error">{error}</div>}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn btn-small" disabled={busy} onClick={() => void run(() => send('PATCH', `/stock-items/${item.id}`, { archived: !item.archivedAt }))}>
          {item.archivedAt ? 'Restore item' : 'Archive item'}
        </button>
        <div className="spacer" />
        {!item.archivedAt && (
          <button className="btn btn-primary btn-small" disabled={busy || !name.trim() || !validNum(reorderLevel)} onClick={save}>Save</button>
        )}
      </div>
    </div>
  );
}

function NewItemDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (i: StockItemDto) => void }) {
  const suppliers = useSuppliers();
  const [name, setName] = useState('');
  const [category, setCategory] = useState<StockCategory>('kitchen');
  const [unit, setUnit] = useState('kg');
  const [reorderLevel, setReorderLevel] = useState('0');
  const [supplierId, setSupplierId] = useState('');
  const [opening, setOpening] = useState('');
  const [openingCost, setOpeningCost] = useState('');
  const { run, busy, error } = useInvAction<StockItemDto>(onCreated);
  const hasOpening = validNum(opening, { positive: true });
  const ok = name.trim() && unit.trim() && validNum(reorderLevel) && (!opening.trim() || (hasOpening && validNum(openingCost)));
  const units = useMemo(() => [...STOCK_UNITS], []);
  return (
    <div className="overlay" onClick={onClose}>
      <form
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (!ok) return;
          void run(() =>
            send<StockItemDto>('POST', '/stock-items', {
              name: name.trim(),
              category,
              unit: unit.trim(),
              reorderLevel: Number(reorderLevel),
              preferredSupplierId: supplierId || null,
              ...(hasOpening ? { openingQuantity: Number(opening), openingUnitCost: Number(openingCost) } : {}),
            }),
          );
        }}
      >
        <h3>New stock item</h3>
        <div className="form-grid">
          <label className="field wide">
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Basmati rice, Coconut oil, Toilet roll" autoFocus />
          </label>
          <label className="field">
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value as StockCategory)}>
              {STOCK_CATEGORIES.map((c) => <option key={c} value={c}>{STOCK_CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="field">
            Unit
            <input list="stock-units" value={unit} onChange={(e) => setUnit(e.target.value)} />
            <datalist id="stock-units">{units.map((u) => <option key={u} value={u} />)}</datalist>
          </label>
          <label className="field">
            Reorder at ({unit || 'unit'})
            <NumInput className="" value={reorderLevel} onChange={setReorderLevel} />
          </label>
          <label className="field">
            Usual supplier
            <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">—</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="field">
            Opening stock ({unit || 'unit'})
            <NumInput className="" value={opening} onChange={setOpening} placeholder="0" />
          </label>
          <label className="field">
            Opening cost per {unit || 'unit'} (LKR)
            <NumInput className="" value={openingCost} onChange={setOpeningCost} placeholder={hasOpening ? 'required' : ''} />
          </label>
        </div>
        <p className="small muted">Recipes and counts use this unit, and it can’t change once stock has moved. For rice, use kg and enter 0.2 for a 200 g portion.</p>
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !ok}>Add item</button>
        </div>
      </form>
    </div>
  );
}
