import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { formatMoney, type AuthUser, type RecipeDto } from '@tev/shared';
import { get, send } from '../../api';
import { Money } from '../frontdesk/common';
import { canEditStock, invKey, NumInput, useInvAction, useStockItems, validNum } from './common';

/** Food cost above this share of the price is highlighted. */
const HIGH_COST_PCT = 35;

/** What each menu item uses from stock, and what that costs against its price. */
export function Recipes({ user }: { user: AuthUser }) {
  const edit = canEditStock(user);
  const recipes = useQuery({ queryKey: invKey('recipes'), queryFn: () => get<RecipeDto[]>('/recipes') });
  const [search, setSearch] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [open, setOpen] = useState<RecipeDto | null>(null);
  const all = recipes.data ?? [];
  const q = search.trim().toLowerCase();
  const shown = all.filter((r) => (!missingOnly || !r.lines.length) && (!q || r.menuItemName.toLowerCase().includes(q) || r.categoryName.toLowerCase().includes(q)));
  const missing = all.filter((r) => !r.lines.length && !r.archived).length;

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Recipes</h2>
          <div className="muted">When the kitchen starts a ticket, each dish’s recipe is taken from stock.</div>
        </div>
      </div>
      <div className="inline-form">
        <input placeholder="Search dishes" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="check-row">
          <input type="checkbox" checked={missingOnly} onChange={(e) => setMissingOnly(e.target.checked)} /> Without a recipe ({missing})
        </label>
      </div>
      {recipes.data && !all.length ? (
        <div className="placeholder">The menu is empty. Add dishes under Admin → Menu &amp; tables first.</div>
      ) : (
        <table className={`table ${edit ? 'clickable' : ''}`}>
          <thead>
            <tr>
              <th>Dish</th>
              <th>Category</th>
              <th>Uses</th>
              <th className="right">Price</th>
              <th className="right">Food cost</th>
              <th className="right">Cost %</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.menuItemId} className={r.archived ? 'inactive' : ''} onClick={() => edit && setOpen(r)}>
                <td><b>{r.menuItemName}</b> {r.archived && <span className="badge">archived</span>}</td>
                <td>{r.categoryName}</td>
                <td className="small">{r.lines.length ? r.lines.map((l) => `${Number(l.quantity)} ${l.unit} ${l.name}`).join(', ') : <span className="muted">no recipe</span>}</td>
                <td className="right"><Money value={r.price} /></td>
                <td className="right">{r.lines.length ? <><Money value={r.cost} />{r.costIncomplete && <span className="muted" title="Some ingredients have no cost yet"> +?</span>}</> : '—'}</td>
                <td className={`right ${r.costPct && Number(r.costPct) > HIGH_COST_PCT ? 'warn-text' : ''}`}>{r.lines.length && r.costPct ? `${r.costPct}%` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <RecipeEditor recipe={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RecipeEditor({ recipe, onClose }: { recipe: RecipeDto; onClose: () => void }) {
  const items = useStockItems();
  const [lines, setLines] = useState(recipe.lines.map((l) => ({ stockItemId: l.stockItemId, quantity: String(Number(l.quantity)) })));
  const { run, busy, error } = useInvAction(onClose);
  const byId = new Map((items.data ?? []).map((i) => [i.id, i]));
  // Archived items already in the recipe stay listed so it can be saved unchanged.
  const options: { id: string; name: string }[] = [
    ...(items.data ?? []).map((i) => ({ id: i.id, name: `${i.name} (${i.unit})` })),
    ...recipe.lines.filter((l) => items.data && !byId.has(l.stockItemId)).map((l) => ({ id: l.stockItemId, name: `${l.name} (archived)` })),
  ];
  // Rounded per line, as the server does, so the editor and the list agree.
  const lineCost = (l: { stockItemId: string; quantity: string }) => Math.round(Number(byId.get(l.stockItemId)?.avgCost ?? 0) * (Number(l.quantity) || 0) * 100) / 100;
  const cost = lines.reduce((s, l) => s + lineCost(l), 0);
  const pct = Number(recipe.price) > 0 ? (cost / Number(recipe.price)) * 100 : null;
  const valid = lines.every((l) => l.stockItemId && validNum(l.quantity, { positive: true })) && new Set(lines.map((l) => l.stockItemId)).size === lines.length;
  const set = (n: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, k) => (k === n ? { ...l, ...patch } : l)));

  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet wide-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="page-head">
          <div>
            <h3 style={{ margin: 0 }}>{recipe.menuItemName}</h3>
            <div className="small muted">{recipe.categoryName} · sells for {formatMoney(recipe.price)} · quantities for one portion, in each item’s unit</div>
          </div>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Stock item</th>
              <th>Quantity</th>
              <th className="right">Cost</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, n) => {
              const it = byId.get(l.stockItemId);
              return (
                <tr key={n}>
                  <td>
                    <select value={l.stockItemId} onChange={(e) => set(n, { stockItemId: e.target.value })}>
                      <option value="">Choose…</option>
                      {options.map((i) => <option key={i.id} value={i.id} disabled={lines.some((x, k) => k !== n && x.stockItemId === i.id)}>{i.name}</option>)}
                    </select>
                  </td>
                  <td>
                    <span className="row">
                      <NumInput value={l.quantity} onChange={(v) => set(n, { quantity: v })} />
                      <span className="small muted">{it?.unit ?? ''}</span>
                    </span>
                  </td>
                  <td className="right">{it?.avgCost ? <Money value={lineCost(l)} /> : <span className="muted">—</span>}</td>
                  <td className="right"><button className="icon-btn" onClick={() => setLines(lines.filter((_, k) => k !== n))}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}><b>Food cost per portion</b>{pct !== null && <span className="muted"> · {pct.toFixed(1)}% of the price</span>}</td>
              <td className="right"><b><Money value={cost} /></b></td>
              <td />
            </tr>
          </tfoot>
        </table>
        <button className="btn btn-small" style={{ marginTop: 10 }} onClick={() => setLines([...lines, { stockItemId: '', quantity: '' }])}>+ Ingredient</button>
        <p className="small muted">Leave a dish without a recipe if it uses nothing you track. Drinks sold by the bottle: 1 bottle.</p>
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !valid} onClick={() => void run(() => send('PUT', `/menu/items/${recipe.menuItemId}/recipe`, { lines: lines.map((l) => ({ stockItemId: l.stockItemId, quantity: Number(l.quantity) })) }))}>
            Save recipe
          </button>
        </div>
      </div>
    </div>
  );
}
