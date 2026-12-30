import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABELS,
  type AuthUser,
  type StockCategory,
  type StockCountDto,
  type StockCountSummaryDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { Money, useSettings } from '../frontdesk/common';
import { canEditStock, invKey, NumInput, Qty, useInvAction, useStockItems, validNum, when } from './common';

/** Past counts, with how far the shelf was from the system. */
export function StockCounts({ user }: { user: AuthUser }) {
  const nav = useNav();
  const counts = useQuery({ queryKey: invKey('counts'), queryFn: () => get<StockCountSummaryDto[]>('/stock-counts') });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Stock counts</h2>
          <div className="muted">Count the shelves; differences are posted as adjustments so the system matches.</div>
        </div>
        {canEditStock(user) && <button className="btn btn-primary" onClick={() => nav.go('stock-count-new')}>New count</button>}
      </div>
      {counts.data && !counts.data.length ? (
        <div className="placeholder">No counts yet. Count everything once when you start, then monthly (or weekly for the bar).</div>
      ) : (
        <table className="table clickable">
          <thead>
            <tr>
              <th>Number</th>
              <th>When</th>
              <th>By</th>
              <th className="right">Items</th>
              <th className="right">Exact</th>
              <th className="right">Outside tolerance</th>
              <th className="right">Difference value</th>
            </tr>
          </thead>
          <tbody>
            {counts.data?.map((c) => (
              <tr key={c.id} onClick={() => setOpen(c.id)}>
                <td><b>{c.number}</b></td>
                <td>{when(c.createdAt)}</td>
                <td>{c.createdByName ?? '—'}</td>
                <td className="right">{c.lineCount}</td>
                <td className="right">{c.matchedCount}</td>
                <td className={`right ${c.flaggedCount ? 'warn-text' : ''}`}>{c.flaggedCount} <span className="muted small">(±{Number(c.tolerancePct)}%)</span></td>
                <td className="right"><Money value={c.varianceValue} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <CountView id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function CountView({ id, onClose }: { id: string; onClose: () => void }) {
  const count = useQuery({ queryKey: invKey('count', id), queryFn: () => get<StockCountDto>(`/stock-counts/${id}`) });
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const c = count.data;
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet wide-sheet" onClick={(e) => e.stopPropagation()}>
        {!c ? (
          <p className="muted">{count.error ? errorText(count.error) : 'Loading…'}</p>
        ) : (
          <>
            <div className="page-head">
              <div>
                <h3 style={{ margin: 0 }}>Count {c.number}</h3>
                <div className="small muted">
                  {when(c.createdAt)}{c.createdByName ? ` · ${c.createdByName}` : ''} · {c.lineCount} items · {c.matchedCount} exact · {c.flaggedCount} outside ±{Number(c.tolerancePct)}%
                </div>
              </div>
              <button className="btn btn-ghost" onClick={onClose}>Close</button>
            </div>
            {c.notes && <div className="note">{c.notes}</div>}
            <label className="check-row" style={{ margin: '10px 0' }}>
              <input type="checkbox" checked={flaggedOnly} onChange={(e) => setFlaggedOnly(e.target.checked)} /> Only lines outside tolerance
            </label>
            <div className="scroll-list">
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="right">System</th>
                    <th className="right">Counted</th>
                    <th className="right">Difference</th>
                    <th className="right">%</th>
                    <th className="right">Value</th>
                  </tr>
                </thead>
                <tbody>
                  {c.lines.filter((l) => !flaggedOnly || l.flagged).map((l) => (
                    <tr key={l.stockItemId} className={l.flagged ? 'low-row' : ''}>
                      <td>{l.name} <span className="small muted">{STOCK_CATEGORY_LABELS[l.category]}</span></td>
                      <td className="right"><Qty value={l.expected} unit={l.unit} /></td>
                      <td className="right"><Qty value={l.counted} unit={l.unit} /></td>
                      <td className="right">{Number(l.variance) === 0 ? <span className="muted">exact</span> : <Qty value={l.variance} unit={l.unit} signed />}</td>
                      <td className="right">{l.variancePct !== null ? `${Number(l.variancePct) > 0 ? '+' : ''}${l.variancePct}%` : Number(l.variance) ? 'new' : '—'}</td>
                      <td className="right">{l.varianceValue ? <Money value={l.varianceValue} /> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5}><b>Total difference</b></td>
                    <td className="right"><b><Money value={c.varianceValue} /></b></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Entering a count. By default the system quantity is hidden ("blind count") so people
 * count what's there instead of confirming a number.
 */
export function NewStockCount() {
  const nav = useNav();
  const items = useStockItems();
  const settings = useSettings();
  const tolerance = settings.data?.stock_count_tolerance_pct ?? 2;
  const [category, setCategory] = useState<'all' | StockCategory>('all');
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [showSystem, setShowSystem] = useState(false);
  const [notes, setNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  const { run, busy, error } = useInvAction<StockCountDto>(() => nav.go('stock-counts'));

  const all = items.data ?? [];
  const shown = all.filter((i) => category === 'all' || i.category === category);
  const entered = all.filter((i) => (counted[i.id] ?? '').trim() !== '');
  const invalid = entered.filter((i) => !validNum(counted[i.id]));
  const flagged = entered.filter((i) => {
    if (invalid.includes(i)) return false;
    const exp = Number(i.quantityOnHand);
    const diff = Number(counted[i.id]) - exp;
    return exp === 0 ? diff !== 0 : Math.abs(diff / exp) * 100 > tolerance;
  });

  const submit = () =>
    void run(() => send<StockCountDto>('POST', '/stock-counts', { notes: notes.trim() || null, lines: entered.map((i) => ({ stockItemId: i.id, counted: Number(counted[i.id]) })) }));

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>New stock count</h2>
          <div className="muted">Fill in what you find. Items left blank are not counted and keep their quantity.</div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => nav.go('stock-counts')}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !entered.length || invalid.length > 0} onClick={() => setConfirming(true)}>
            Post count ({entered.length})
          </button>
        </div>
      </div>
      <div className="inline-form">
        <div className="seg">
          <button className={category === 'all' ? 'on' : ''} onClick={() => setCategory('all')}>All</button>
          {STOCK_CATEGORIES.map((c) => (
            <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>{STOCK_CATEGORY_LABELS[c]}</button>
          ))}
        </div>
        <label className="check-row" title="Hidden by default so the count isn't influenced by the system number">
          <input type="checkbox" checked={showSystem} onChange={(e) => setShowSystem(e.target.checked)} /> Show system quantities
        </label>
        <button className="btn btn-small" onClick={() => setCounted({ ...counted, ...Object.fromEntries(shown.filter((i) => !(counted[i.id] ?? '').trim()).map((i) => [i.id, '0'])) })} title="For items you looked for and found none of">
          Blank → 0 for this list
        </button>
      </div>
      {items.data && !all.length && <div className="placeholder">No stock items to count yet.</div>}
      <table className="table count-table">
        <thead>
          <tr>
            <th>Item</th>
            <th>Category</th>
            {showSystem && <th className="right">System</th>}
            <th>Counted</th>
            {showSystem && <th className="right">Difference</th>}
          </tr>
        </thead>
        <tbody>
          {shown.map((i) => {
            const v = counted[i.id] ?? '';
            const diff = v.trim() !== '' && validNum(v) ? Number(v) - Number(i.quantityOnHand) : null;
            return (
              <tr key={i.id} className={flagged.includes(i) && showSystem ? 'low-row' : ''}>
                <td><b>{i.name}</b></td>
                <td>{STOCK_CATEGORY_LABELS[i.category]}</td>
                {showSystem && <td className="right"><Qty value={i.quantityOnHand} unit={i.unit} /></td>}
                <td>
                  <span className="row">
                    <NumInput value={v} onChange={(x) => setCounted({ ...counted, [i.id]: x })} />
                    <span className="small muted">{i.unit}</span>
                  </span>
                </td>
                {showSystem && <td className="right">{diff === null ? '' : diff === 0 ? <span className="muted">exact</span> : <Qty value={+diff.toFixed(3)} unit={i.unit} signed />}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
      <label className="field" style={{ marginTop: 14, maxWidth: 520 }}>
        Notes
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Month-end count, kitchen store" />
      </label>
      {error && <div className="error">{error}</div>}

      {confirming && (
        <div className="overlay" onClick={() => setConfirming(false)}>
          <div className="sheet small-sheet" onClick={(e) => e.stopPropagation()}>
            <h3>Post this count?</h3>
            <p>
              {entered.length} item{entered.length === 1 ? '' : 's'} will be set to what you counted.{' '}
              {flagged.length ? <b className="warn-text">{flagged.length} differ from the system by more than {tolerance}%.</b> : 'All are within tolerance.'}
            </p>
            {flagged.length > 0 && (
              <ul className="small">
                {flagged.slice(0, 8).map((i) => <li key={i.id}>{i.name}: system {Number(i.quantityOnHand)} {i.unit}, counted {Number(counted[i.id])} {i.unit}</li>)}
                {flagged.length > 8 && <li>…and {flagged.length - 8} more</li>}
              </ul>
            )}
            <p className="small muted">It can’t be undone, but a later count or an adjustment can correct any line.</p>
            {error && <div className="error">{error}</div>}
            <div className="sheet-actions">
              <button className="btn" onClick={() => setConfirming(false)}>Back</button>
              <button className="btn btn-primary" disabled={busy} onClick={submit}>Post count</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
