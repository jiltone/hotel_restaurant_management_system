import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { can, type AuthUser, type StaffDto } from '@tev/shared';
import { errorText, get, send } from '../api';

export function StaffPage({ user }: { user: AuthUser }) {
  const qc = useQueryClient();
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => get<StaffDto[]>('/staff') });
  const canWrite = can(user.role, 'staff', 'write');
  const [form, setForm] = useState({ fullName: '', position: '', phone: '' });
  const create = useMutation({
    mutationFn: () =>
      send<StaffDto>('POST', '/staff', {
        fullName: form.fullName,
        position: form.position || null,
        phone: form.phone || null,
      }),
    onSuccess: () => {
      setForm({ fullName: '', position: '', phone: '' });
      void qc.invalidateQueries({ queryKey: ['staff'] });
    },
  });
  const archive = useMutation({
    mutationFn: (id: string) => send('PATCH', `/staff/${id}`, { archived: true }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['staff'] }),
  });

  return (
    <div>
      <h2>Staff</h2>
      {!canWrite && <p className="muted">You can see your own staff record. Shifts and attendance arrive in Phase 5.</p>}
      {canWrite && (
        <form
          className="inline-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <input placeholder="Full name" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          <input placeholder="Position" value={form.position} onChange={(e) => setForm({ ...form, position: e.target.value })} />
          <input placeholder="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <button className="btn btn-primary" disabled={!form.fullName || create.isPending}>Add staff</button>
        </form>
      )}
      {create.error && <div className="error">{errorText(create.error)}</div>}
      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Position</th>
            <th>Phone</th>
            {canWrite && <th />}
          </tr>
        </thead>
        <tbody>
          {staff.data?.map((s) => (
            <tr key={s.id}>
              <td>{s.fullName}</td>
              <td>{s.position ?? '—'}</td>
              <td>{s.phone ?? '—'}</td>
              {canWrite && (
                <td className="right">
                  <button className="btn btn-small" onClick={() => archive.mutate(s.id)}>Archive</button>
                </td>
              )}
            </tr>
          ))}
          {staff.data?.length === 0 && (
            <tr>
              <td colSpan={4} className="muted">No staff records yet.</td>
            </tr>
          )}
        </tbody>
      </table>
      {staff.error && <div className="error">{errorText(staff.error)}</div>}
    </div>
  );
}
