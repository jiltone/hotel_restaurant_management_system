import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { GuestDto, ReservationSummaryDto } from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { pmsKey } from './common';
import { ResTable } from './FrontDesk';

type Form = { fullName: string; phone: string; email: string; country: string; passportOrNic: string; dateOfBirth: string; notes: string };
const EMPTY: Form = { fullName: '', phone: '', email: '', country: '', passportOrNic: '', dateOfBirth: '', notes: '' };
const toForm = (g: GuestDto): Form => ({
  fullName: g.fullName,
  phone: g.phone ?? '',
  email: g.email ?? '',
  country: g.country ?? '',
  passportOrNic: g.passportOrNic ?? '',
  dateOfBirth: g.dateOfBirth ?? '',
  notes: g.notes ?? '',
});
const toBody = (f: Form) => ({
  fullName: f.fullName,
  phone: f.phone || null,
  email: f.email || null,
  country: f.country || null,
  passportOrNic: f.passportOrNic || null,
  dateOfBirth: f.dateOfBirth || null,
  notes: f.notes || null,
});

export function Guests() {
  const nav = useNav();
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null); // null = not editing
  const list = useQuery({ queryKey: pmsKey('guests', q), queryFn: () => get<GuestDto[]>('/guests', q.trim() ? { q: q.trim() } : {}) });
  const detail = useQuery({
    queryKey: pmsKey('guest', selected),
    queryFn: () => get<GuestDto & { reservations: ReservationSummaryDto[] }>(`/guests/${selected}`),
    enabled: !!selected,
  });
  const save = useMutation({
    mutationFn: () => (selected ? send<GuestDto>('PATCH', `/guests/${selected}`, toBody(form!)) : send<GuestDto>('POST', '/guests', toBody(form!))),
    onSuccess: (g) => {
      setForm(null);
      setSelected(g.id);
      void qc.invalidateQueries({ queryKey: ['pms'] });
    },
  });

  return (
    <div className="grid-2 wide-left">
      <div>
        <div className="page-head">
          <h2>Guests</h2>
          <button className="btn btn-primary" onClick={() => { setSelected(null); setForm(EMPTY); }}>+ New guest</button>
        </div>
        <input placeholder="Search name, phone, email or passport…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 12 }} />
        {list.error && <div className="error">{errorText(list.error)}</div>}
        <table className="table clickable">
          <thead>
            <tr>
              <th>Name</th>
              <th>Phone</th>
              <th>Country</th>
              <th className="right">Stays</th>
            </tr>
          </thead>
          <tbody>
            {list.data?.map((g) => (
              <tr key={g.id} className={g.id === selected ? 'selected' : ''} onClick={() => { setSelected(g.id); setForm(null); }}>
                <td>{g.fullName}</td>
                <td>{g.phone ?? '—'}</td>
                <td>{g.country ?? '—'}</td>
                <td className="right">{g.stayCount ?? 0}</td>
              </tr>
            ))}
            {list.data?.length === 0 && (
              <tr>
                <td colSpan={4} className="muted small">No guests found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div>
        {form ? (
          <div className="panel">
            <h3>{selected ? 'Edit guest' : 'New guest'}</h3>
            <div className="form-grid one">
              {(
                [
                  ['fullName', 'Full name *', 'text'],
                  ['phone', 'Phone', 'text'],
                  ['email', 'Email', 'email'],
                  ['country', 'Country', 'text'],
                  ['passportOrNic', 'Passport / NIC', 'text'],
                  ['dateOfBirth', 'Date of birth', 'date'],
                  ['notes', 'Notes (preferences, allergies)', 'text'],
                ] as const
              ).map(([k, label, type]) => (
                <label key={k} className="field">
                  {label}
                  <input type={type} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
                </label>
              ))}
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn btn-primary" disabled={!form.fullName.trim() || save.isPending} onClick={() => save.mutate()}>Save</button>
              <button className="btn" onClick={() => setForm(null)}>Cancel</button>
            </div>
            {save.error && <div className="error">{errorText(save.error)}</div>}
          </div>
        ) : detail.data ? (
          <div className="panel">
            <div className="page-head">
              <h3>{detail.data.fullName}</h3>
              <button className="btn btn-small" onClick={() => setForm(toForm(detail.data!))}>Edit</button>
            </div>
            <div className="muted small">
              {[detail.data.phone, detail.data.email, detail.data.country, detail.data.passportOrNic].filter(Boolean).join(' · ') || 'No contact details'}
            </div>
            {detail.data.notes && <div className="note">{detail.data.notes}</div>}
            <h4>Stays</h4>
            <ResTable items={detail.data.reservations} onOpen={(id) => nav.go('reservation', { id })} />
          </div>
        ) : (
          <div className="placeholder muted">Select a guest to see their details and stay history.</div>
        )}
      </div>
    </div>
  );
}
