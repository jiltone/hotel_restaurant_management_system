import { useState } from 'react';
import type { AuthUser, SupplierDto } from '@tev/shared';
import { send } from '../../api';
import { canEditStock, useInvAction, useSuppliers } from './common';

export function Suppliers({ user }: { user: AuthUser }) {
  const edit = canEditStock(user);
  const [showArchived, setShowArchived] = useState(false);
  const suppliers = useSuppliers(showArchived);
  const [editing, setEditing] = useState<SupplierDto | 'new' | null>(null);
  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Suppliers</h2>
          <div className="muted">Who you buy from. Set each stock item’s usual supplier on the Stock page.</div>
        </div>
        <div className="row">
          <label className="check-row"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Archived</label>
          {edit && <button className="btn btn-primary" onClick={() => setEditing('new')}>New supplier</button>}
        </div>
      </div>
      {suppliers.data && !suppliers.data.length ? (
        <div className="placeholder">No suppliers yet.</div>
      ) : (
        <table className={`table ${edit ? 'clickable' : ''}`}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Phone</th>
              <th>Address</th>
              <th className="right">Items</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {suppliers.data?.map((s) => (
              <tr key={s.id} className={s.archivedAt ? 'inactive' : ''} onClick={() => edit && setEditing(s)}>
                <td><b>{s.name}</b> {s.archivedAt && <span className="badge">archived</span>}</td>
                <td>{s.phone ?? '—'}</td>
                <td>{s.address ?? '—'}</td>
                <td className="right">{s.itemCount}</td>
                <td className="small">{s.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <SupplierDialog supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function SupplierDialog({ supplier, onClose }: { supplier: SupplierDto | null; onClose: () => void }) {
  const [name, setName] = useState(supplier?.name ?? '');
  const [phone, setPhone] = useState(supplier?.phone ?? '');
  const [address, setAddress] = useState(supplier?.address ?? '');
  const [notes, setNotes] = useState(supplier?.notes ?? '');
  const { run, busy, error } = useInvAction(onClose);
  const body = { name: name.trim(), phone: phone.trim() || null, address: address.trim() || null, notes: notes.trim() || null };
  return (
    <div className="overlay" onClick={onClose}>
      <form
        className="sheet small-sheet"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void run(() => (supplier ? send('PATCH', `/suppliers/${supplier.id}`, body) : send('POST', '/suppliers', body)));
        }}
      >
        <h3>{supplier ? 'Edit supplier' : 'New supplier'}</h3>
        <div className="form-grid one">
          <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></label>
          <label className="field">Phone<input value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
          <label className="field">Address<input value={address} onChange={(e) => setAddress(e.target.value)} /></label>
          <label className="field">Notes<textarea className="textarea" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. delivers Tue & Fri, cash only" /></label>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="sheet-actions">
          {supplier && (
            <button type="button" className="btn" disabled={busy} onClick={() => void run(() => send('PATCH', `/suppliers/${supplier.id}`, { archived: !supplier.archivedAt }))}>
              {supplier.archivedAt ? 'Restore' : 'Archive'}
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !name.trim()}>Save</button>
        </div>
      </form>
    </div>
  );
}
