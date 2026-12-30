import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { formatMoney, KITCHEN_STATIONS, stationLabel, type MenuCategoryDto, type MenuItemDto, type TableDto } from '@tev/shared';
import { errorText, get, send } from '../../api';
import { MenuPhoto, posKey, useMenu } from './common';

/** Owner/manager: menu categories, items, options, and dining tables. */
export function MenuSetup() {
  const [tab, setTab] = useState<'menu' | 'tables'>('menu');
  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Menu &amp; tables</h2>
          <div className="muted">Prices are in LKR. Service charge and taxes come from Settings.</div>
        </div>
        <div className="seg">
          <button className={tab === 'menu' ? 'on' : ''} onClick={() => setTab('menu')}>Menu</button>
          <button className={tab === 'tables' ? 'on' : ''} onClick={() => setTab('tables')}>Tables</button>
        </div>
      </div>
      {tab === 'menu' ? <MenuEditor /> : <TablesEditor />}
    </div>
  );
}

function useSave() {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['pos'] });
    },
    onError: (e) => setError(errorText(e)),
  });
  /** Resolves true on success; errors are shown, not thrown. */
  const run = (fn: () => Promise<unknown>) => m.mutateAsync(fn).then(() => true, () => false);
  return { run, busy: m.isPending, error };
}

function MenuEditor() {
  const menu = useMenu(true);
  const { run, busy, error } = useSave();
  const [selected, setSelected] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const cats = (menu.data?.categories ?? []).filter((c) => showArchived || !c.archivedAt);
  const cat = cats.find((c) => c.id === selected) ?? cats[0] ?? null;
  const items = (menu.data?.items ?? []).filter((i) => i.categoryId === cat?.id && (showArchived || !i.archivedAt));

  return (
    <div className="grid-2 menu-editor">
      <div className="panel">
        <h3>Categories</h3>
        {cats.map((c) => (
          <button key={c.id} className={`list-row as-button ${c.id === cat?.id ? 'selected-row' : ''}`} onClick={() => setSelected(c.id)}>
            <span className={c.archivedAt ? 'muted' : ''}>
              {c.name} {c.archivedAt && <span className="badge">archived</span>}
            </span>
            <span className="badge">{stationLabel(c.kitchenStation)}</span>
          </button>
        ))}
        {!cats.length && <p className="muted">No categories yet — start with e.g. “Rice &amp; curry”, “Drinks”.</p>}
        <CategoryForm key={`new-${cats.length}`} busy={busy} onSave={(body) => run(() => send<MenuCategoryDto>('POST', '/menu/categories', { ...body, sortOrder: cats.length }))} />
        <label className="check-row small" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      </div>

      <div className="panel">
        {error && <div className="error">{error}</div>}
        {!cat ? (
          <p className="muted">Add a category first.</p>
        ) : (
          <>
            <div className="page-head">
              <h3 style={{ margin: 0 }}>{cat.name}</h3>
              <div className="row">
                <CategoryForm
                  key={cat.id}
                  compact
                  initial={cat}
                  busy={busy}
                  onSave={(body) => run(() => send('PATCH', `/menu/categories/${cat.id}`, body))}
                />
                <button className="btn btn-small" onClick={() => void run(() => send('PATCH', `/menu/categories/${cat.id}`, { archived: !cat.archivedAt }))}>
                  {cat.archivedAt ? 'Restore' : 'Archive'}
                </button>
              </div>
            </div>
            {items.map((i) => (
              <ItemRow key={i.id} item={i} busy={busy} run={run} />
            ))}
            {!items.length && <p className="muted">No items in this category.</p>}
            <NewItemForm key={`${cat.id}-${items.length}`} categoryId={cat.id} busy={busy} run={run} />
          </>
        )}
      </div>
    </div>
  );
}

function CategoryForm({ initial, compact, busy, onSave }: { initial?: MenuCategoryDto; compact?: boolean; busy: boolean; onSave: (b: { name: string; kitchenStation: string }) => Promise<boolean> }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [station, setStation] = useState(initial?.kitchenStation ?? 'kitchen');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    void onSave({ name: name.trim(), kitchenStation: station }).then((ok) => ok && !initial && setName(''));
  };
  return (
    <form className={compact ? 'row' : 'inline-form'} onSubmit={submit}>
      <input placeholder="New category" value={name} onChange={(e) => setName(e.target.value)} />
      <select value={station} onChange={(e) => setStation(e.target.value)} title="Tickets for this category go to">
        {[...new Set([...KITCHEN_STATIONS, station])].map((s) => (
          <option key={s} value={s}>{stationLabel(s)}</option>
        ))}
      </select>
      <button className="btn btn-small" disabled={busy || !name.trim()}>{initial ? 'Save' : 'Add'}</button>
    </form>
  );
}

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;

function NewItemForm({ categoryId, busy, run }: { categoryId: string; busy: boolean; run: Run }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  return (
    <form
      className="inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => send<MenuItemDto>('POST', '/menu/items', { categoryId, name: name.trim(), price: Number(price) }));
      }}
    >
      <input placeholder="New item" value={name} onChange={(e) => setName(e.target.value)} />
      <input className="num-input" type="number" min={0} placeholder="Price" value={price} onChange={(e) => setPrice(e.target.value)} />
      <button className="btn btn-small btn-primary" disabled={busy || !name.trim() || price === ''}>Add item</button>
    </form>
  );
}

function ItemRow({ item, busy, run }: { item: MenuItemDto; busy: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(item.name);
  const [price, setPrice] = useState(item.price);
  const [taxInclusive, setTaxInclusive] = useState(item.taxInclusive);
  const [mods, setMods] = useState(item.modifiers.map((m) => ({ id: m.id as string | undefined, name: m.name, priceDelta: m.priceDelta })));

  if (!open)
    return (
      <button className={`list-row as-button ${item.archivedAt ? 'muted' : ''}`} onClick={() => setOpen(true)}>
        <span className="row">
          <MenuPhoto item={item} className="thumb" />
          {item.name}
          {!item.isAvailable && <span className="badge kot-cancelled" style={{ marginLeft: 6 }}>sold out</span>}
          {item.archivedAt && <span className="badge" style={{ marginLeft: 6 }}>archived</span>}
          {item.modifiers.length > 0 && <span className="small muted"> · {item.modifiers.length} option{item.modifiers.length === 1 ? '' : 's'}</span>}
        </span>
        <span className="money">{formatMoney(item.price)}</span>
      </button>
    );

  const save = async () => {
    const ok = await run(async () => {
      await send('PATCH', `/menu/items/${item.id}`, { name: name.trim(), price: Number(price), taxInclusive });
      await send('PUT', `/menu/items/${item.id}/modifiers`, { modifiers: mods.filter((m) => m.name.trim()).map((m) => ({ ...m, name: m.name.trim(), priceDelta: Number(m.priceDelta) || 0 })) });
    });
    if (ok) setOpen(false);
  };

  return (
    <div className="item-edit">
      <PhotoPicker item={item} busy={busy} run={run} />
      <div className="form-grid">
        <label className="field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Price (LKR)
          <input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
      </div>
      <label className="check-row" style={{ marginTop: 8 }}>
        <input type="checkbox" checked={taxInclusive} onChange={(e) => setTaxInclusive(e.target.checked)} />
        Price already includes service charge &amp; taxes
      </label>
      <h4>Options</h4>
      {mods.map((m, n) => (
        <div key={m.id ?? `new-${n}`} className="row" style={{ marginBottom: 6 }}>
          <input value={m.name} placeholder="e.g. Extra egg" onChange={(e) => setMods(mods.map((x, k) => (k === n ? { ...x, name: e.target.value } : x)))} />
          <input className="num-input" type="number" value={m.priceDelta} title="Added to the price (can be negative)" onChange={(e) => setMods(mods.map((x, k) => (k === n ? { ...x, priceDelta: e.target.value } : x)))} />
          <button type="button" className="icon-btn" onClick={() => setMods(mods.filter((_, k) => k !== n))}>✕</button>
        </div>
      ))}
      <button type="button" className="btn btn-small" onClick={() => setMods([...mods, { id: undefined, name: '', priceDelta: '0' }])}>+ Option</button>
      <div className="row" style={{ marginTop: 12 }}>
        <button className="btn btn-small" onClick={() => void run(() => send('PATCH', `/menu/items/${item.id}`, { archived: !item.archivedAt }))}>
          {item.archivedAt ? 'Restore' : 'Archive'}
        </button>
        <div className="spacer" />
        <button className="btn btn-small" onClick={() => setOpen(false)}>Cancel</button>
        <button className="btn btn-small btn-primary" disabled={busy || !name.trim()} onClick={() => void save()}>Save</button>
      </div>
    </div>
  );
}

/** Photo for an item. Saved straight away, separately from the item's Save button. */
function PhotoPicker({ item, busy, run }: { item: MenuItemDto; busy: boolean; run: Run }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = async (file: File | undefined) => {
    if (input.current) input.current.value = '';
    if (!file) return;
    setError(null);
    try {
      const body = await shrinkPhoto(file);
      await run(() => send('PUT', `/menu/items/${item.id}/image`, body));
    } catch {
      setError('This file could not be read as a picture. Use a JPEG, PNG or WebP photo.');
    }
  };
  return (
    <div className="photo-picker">
      <MenuPhoto item={item} className="photo-preview" />
      <div>
        <div className="row">
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => input.current?.click()}>
            {item.imageVersion ? 'Change photo…' : 'Add photo…'}
          </button>
          {item.imageVersion && (
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => void run(() => send('DELETE', `/menu/items/${item.id}/image`))}>
              Remove
            </button>
          )}
        </div>
        <div className="small muted" style={{ marginTop: 6 }}>Shown on the order screen. Square photos look best. Saved straight away.</div>
        {error && <div className="error" style={{ marginTop: 6 }}>{error}</div>}
      </div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}

/** Scales a photo down to at most 640 px and re-encodes it as JPEG (typically 40–90 kB). */
async function shrinkPhoto(file: File): Promise<{ mimeType: 'image/jpeg'; data: string }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff'; // transparent PNGs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return { mimeType: 'image/jpeg', data: dataUrl.slice(dataUrl.indexOf(',') + 1) };
}

function TablesEditor() {
  const tables = useQuery({ queryKey: posKey('tables', 'all'), queryFn: () => get<TableDto[]>('/tables', { includeArchived: true }) });
  const { run, busy, error } = useSave();
  const [label, setLabel] = useState('');
  const [seats, setSeats] = useState('4');
  const [area, setArea] = useState('');
  return (
    <div className="panel">
      {error && <div className="error">{error}</div>}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => send('POST', '/tables', { label: label.trim(), seats: Number(seats), area: area.trim() || null })).then((ok) => ok && setLabel(''));
        }}
      >
        <input placeholder="Label, e.g. T1 or Pool deck" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input className="num-input" type="number" min={1} value={seats} onChange={(e) => setSeats(e.target.value)} title="Seats" />
        <input placeholder="Area (optional), e.g. Garden" value={area} onChange={(e) => setArea(e.target.value)} />
        <button className="btn btn-primary btn-small" disabled={busy || !label.trim() || Number(seats) < 1}>Add table</button>
      </form>
      <table className="table">
        <thead>
          <tr>
            <th>Table</th>
            <th>Seats</th>
            <th>Area</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {tables.data?.map((t) => (
            <tr key={t.id} className={t.archivedAt ? 'inactive' : ''}>
              <td><b>{t.label}</b></td>
              <td>{t.seats}</td>
              <td>{t.area ?? '—'}</td>
              <td className="right">
                <button className="btn btn-small" onClick={() => void run(() => send('PATCH', `/tables/${t.id}`, { archived: !t.archivedAt }))}>
                  {t.archivedAt ? 'Restore' : 'Archive'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {tables.data && !tables.data.length && <p className="muted">No tables yet.</p>}
    </div>
  );
}
