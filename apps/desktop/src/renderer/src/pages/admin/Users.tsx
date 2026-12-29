import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { ROLE_LABELS, USER_ROLES, type AuthUser, type StaffDto, type UserDto, type UserRole } from '@tev/shared';
import { errorText, get, send } from '../../api';

const EMPTY = { username: '', password: '', pin: '', role: 'reception' as UserRole, staffId: '' };

export function Users({ me }: { me: AuthUser }) {
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => get<UserDto[]>('/users') });
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => get<StaffDto[]>('/staff') });
  const [form, setForm] = useState(EMPTY);
  const [pinFor, setPinFor] = useState<{ id: string; pin: string } | null>(null);
  const [pwFor, setPwFor] = useState<{ id: string; pw: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const invalidate = () => void qc.invalidateQueries({ queryKey: ['users'] });

  const create = useMutation({
    mutationFn: () =>
      send<UserDto>('POST', '/users', {
        username: form.username,
        password: form.password,
        role: form.role,
        pin: form.pin || undefined,
        staffId: form.staffId || null,
      }),
    onSuccess: () => {
      setForm(EMPTY);
      invalidate();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => send<UserDto>('PATCH', `/users/${id}`, patch),
    onSuccess: (_data, vars) => {
      setPinFor(null);
      if (vars.patch.password) {
        setPwFor(null);
        setNotice(
          vars.id === me.id
            ? 'Password changed. You will be asked to sign in again with the new password.'
            : 'Password changed. That user has been signed out everywhere.',
        );
      }
      invalidate();
    },
  });
  const staffName = (id: string | null) => staff.data?.find((s) => s.id === id)?.fullName ?? '—';

  return (
    <div>
      <h2>Users</h2>
      <form
        className="inline-form"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <input placeholder="Username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
        <input type="password" placeholder="Password (8+ chars)" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <input placeholder="PIN (optional)" inputMode="numeric" maxLength={6} value={form.pin} onChange={(e) => setForm({ ...form, pin: e.target.value.replace(/\D/g, '') })} />
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as UserRole })}>
          {USER_ROLES.map((r) => (
            <option key={r} value={r}>{ROLE_LABELS[r]}</option>
          ))}
        </select>
        <select value={form.staffId} onChange={(e) => setForm({ ...form, staffId: e.target.value })}>
          <option value="">No staff link</option>
          {staff.data?.map((s) => (
            <option key={s.id} value={s.id}>{s.fullName}</option>
          ))}
        </select>
        <button className="btn btn-primary" disabled={!form.username || form.password.length < 8 || create.isPending}>Add user</button>
      </form>
      {create.error && <div className="error">{errorText(create.error)}</div>}
      {update.error && <div className="error">{errorText(update.error)}</div>}
      {notice && <div className="ok">{notice}</div>}

      <table className="table">
        <thead>
          <tr>
            <th>Username</th>
            <th>Role</th>
            <th>Staff</th>
            <th>Password</th>
            <th>PIN</th>
            <th>Last login</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {users.data?.map((u) => (
            <tr key={u.id} className={u.isActive ? '' : 'inactive'}>
              <td>{u.username}{u.id === me.id && <span className="tag">you</span>}</td>
              <td>
                <select
                  value={u.role}
                  disabled={u.id === me.id}
                  onChange={(e) => update.mutate({ id: u.id, patch: { role: e.target.value } })}
                >
                  {USER_ROLES.map((r) => (
                    <option key={r} value={r}>{ROLE_LABELS[r]}</option>
                  ))}
                </select>
              </td>
              <td>{staffName(u.staffId)}</td>
              <td>
                {pwFor?.id === u.id ? (
                  <span className="row">
                    <input
                      type="password"
                      className="pw-input"
                      placeholder="8+ characters"
                      value={pwFor.pw}
                      onChange={(e) => setPwFor({ id: u.id, pw: e.target.value })}
                    />
                    <button className="btn btn-small" disabled={pwFor.pw.length < 8} onClick={() => update.mutate({ id: u.id, patch: { password: pwFor.pw } })}>Save</button>
                    <button className="btn btn-small" onClick={() => setPwFor(null)}>Cancel</button>
                  </span>
                ) : (
                  <button className="btn btn-small" onClick={() => { setNotice(null); setPwFor({ id: u.id, pw: '' }); }}>Change</button>
                )}
              </td>
              <td>
                {pinFor?.id === u.id ? (
                  <span className="row">
                    <input className="pin-input" inputMode="numeric" maxLength={6} value={pinFor.pin} onChange={(e) => setPinFor({ id: u.id, pin: e.target.value.replace(/\D/g, '') })} />
                    <button className="btn btn-small" disabled={pinFor.pin.length < 4} onClick={() => update.mutate({ id: u.id, patch: { pin: pinFor.pin } })}>Save</button>
                  </span>
                ) : (
                  <button className="btn btn-small" onClick={() => setPinFor({ id: u.id, pin: '' })}>{u.hasPin ? 'Change' : 'Set'}</button>
                )}
              </td>
              <td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—'}</td>
              <td>{u.isActive ? 'Active' : 'Inactive'}</td>
              <td className="right">
                {u.id !== me.id && (
                  <button className="btn btn-small" onClick={() => update.mutate({ id: u.id, patch: { isActive: !u.isActive } })}>
                    {u.isActive ? 'Deactivate' : 'Reactivate'}
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {users.error && <div className="error">{errorText(users.error)}</div>}
    </div>
  );
}
