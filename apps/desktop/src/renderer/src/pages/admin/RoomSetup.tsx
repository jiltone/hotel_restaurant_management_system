import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  addDays,
  formatDate,
  MEAL_PLAN_LABELS,
  MEAL_PLANS,
  type MealPlan,
  type NightAuditResultDto,
  type RatePlanDto,
  type RoomDto,
  type RoomTypeDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { Money, pmsKey, useToday } from '../frontdesk/common';

export function RoomSetup() {
  const qc = useQueryClient();
  const today = useToday();
  const types = useQuery({ queryKey: pmsKey('room-types', 'all'), queryFn: () => get<RoomTypeDto[]>('/room-types', { includeArchived: 'true' }) });
  const rooms = useQuery({ queryKey: pmsKey('rooms', 'all'), queryFn: () => get<RoomDto[]>('/rooms', { includeArchived: 'true' }) });
  const plans = useQuery({ queryKey: pmsKey('rate-plans'), queryFn: () => get<RatePlanDto[]>('/rate-plans') });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['pms'] });
  const activeTypes = types.data?.filter((t) => !t.archivedAt) ?? [];

  const [tForm, setTForm] = useState({ name: '', maxAdults: '2', maxChildren: '0', baseRate: '', description: '' });
  const [rForm, setRForm] = useState({ number: '', roomTypeId: '', floorOrBlock: '' });
  const [pForm, setPForm] = useState({ roomTypeId: '', name: '', mealPlan: 'BB' as MealPlan, validFrom: today, validTo: addDays(today, 90), nightlyRate: '' });
  const [editRate, setEditRate] = useState<{ id: string; value: string } | null>(null);
  const [audit, setAudit] = useState<NightAuditResultDto | null>(null);

  const m = useMutation({
    mutationFn: ({ method, path, body }: { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: unknown }) => send(method, path, body),
    onSuccess: refresh,
  });
  const runAudit = useMutation({
    mutationFn: () => send<NightAuditResultDto>('POST', '/night-audit/run', {}),
    onSuccess: (r) => {
      setAudit(r);
      refresh();
    },
  });

  return (
    <div>
      <div className="page-head">
        <h2>Room setup</h2>
        <div className="row">
          {audit && (
            <span className="ok small">
              Night audit through {formatDate(audit.businessDate)}: {audit.chargesPosted} night(s) posted for {audit.reservations} in-house stay(s).
            </span>
          )}
          <button className="btn" disabled={runAudit.isPending} onClick={() => runAudit.mutate()} title="Posts any room nights not yet charged. Safe to run any time.">
            Run night audit now
          </button>
        </div>
      </div>
      {(m.error || runAudit.error) && <div className="error">{errorText(m.error ?? runAudit.error)}</div>}

      <section className="panel">
        <h3>Room types</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Sleeps</th>
              <th className="right">Base rate / night</th>
              <th className="right">Rooms</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {types.data?.map((t) => (
              <tr key={t.id} className={t.archivedAt ? 'inactive' : ''}>
                <td>
                  <strong>{t.name}</strong>
                  {t.description && <div className="muted small">{t.description}</div>}
                </td>
                <td>
                  {t.maxAdults} adults{t.maxChildren ? ` + ${t.maxChildren} children` : ''}
                </td>
                <td className="right">
                  {editRate?.id === t.id ? (
                    <span className="row" style={{ justifyContent: 'flex-end' }}>
                      <input className="num-input" type="number" value={editRate.value} onChange={(e) => setEditRate({ id: t.id, value: e.target.value })} />
                      <button
                        className="btn btn-small"
                        onClick={() => m.mutate({ method: 'PATCH', path: `/room-types/${t.id}`, body: { baseRate: Number(editRate.value) } }, { onSuccess: () => setEditRate(null) })}
                      >
                        Save
                      </button>
                    </span>
                  ) : (
                    <button className="link" onClick={() => setEditRate({ id: t.id, value: t.baseRate })}>
                      <Money value={t.baseRate} />
                    </button>
                  )}
                </td>
                <td className="right">{t.roomCount}</td>
                <td className="right">
                  <button className="btn btn-small" onClick={() => m.mutate({ method: 'PATCH', path: `/room-types/${t.id}`, body: { archived: !t.archivedAt } })}>
                    {t.archivedAt ? 'Restore' : 'Archive'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate(
              {
                method: 'POST',
                path: '/room-types',
                body: { name: tForm.name, maxAdults: Number(tForm.maxAdults), maxChildren: Number(tForm.maxChildren), baseRate: Number(tForm.baseRate), description: tForm.description || null },
              },
              { onSuccess: () => setTForm({ name: '', maxAdults: '2', maxChildren: '0', baseRate: '', description: '' }) },
            );
          }}
        >
          <input placeholder="Type name (e.g. Deluxe Double)" value={tForm.name} onChange={(e) => setTForm({ ...tForm, name: e.target.value })} />
          <label className="row small">Adults <input className="num-input" type="number" min={1} value={tForm.maxAdults} onChange={(e) => setTForm({ ...tForm, maxAdults: e.target.value })} /></label>
          <label className="row small">Children <input className="num-input" type="number" min={0} value={tForm.maxChildren} onChange={(e) => setTForm({ ...tForm, maxChildren: e.target.value })} /></label>
          <input className="num-input" type="number" min={0} placeholder="Base rate" value={tForm.baseRate} onChange={(e) => setTForm({ ...tForm, baseRate: e.target.value })} />
          <input placeholder="Description (optional)" value={tForm.description} onChange={(e) => setTForm({ ...tForm, description: e.target.value })} />
          <button className="btn btn-primary" disabled={!tForm.name || tForm.baseRate === ''}>Add room type</button>
        </form>
      </section>

      <section className="panel">
        <h3>Rooms</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Number</th>
              <th>Type</th>
              <th>Block / floor</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rooms.data?.map((r) => (
              <tr key={r.id} className={r.archivedAt ? 'inactive' : ''}>
                <td><strong>{r.number}</strong></td>
                <td>
                  <select value={r.roomTypeId} disabled={!!r.archivedAt} onChange={(e) => m.mutate({ method: 'PATCH', path: `/rooms/${r.id}`, body: { roomTypeId: e.target.value } })}>
                    {activeTypes.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                    {!activeTypes.some((t) => t.id === r.roomTypeId) && <option value={r.roomTypeId}>{r.roomTypeName}</option>}
                  </select>
                </td>
                <td>{r.floorOrBlock ?? '—'}</td>
                <td>{r.archivedAt ? 'Archived' : r.housekeepingStatus.replace('_', ' ')}</td>
                <td className="right">
                  <button className="btn btn-small" onClick={() => m.mutate({ method: 'PATCH', path: `/rooms/${r.id}`, body: { archived: !r.archivedAt } })}>
                    {r.archivedAt ? 'Restore' : 'Archive'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate(
              { method: 'POST', path: '/rooms', body: { number: rForm.number, roomTypeId: rForm.roomTypeId, floorOrBlock: rForm.floorOrBlock || null } },
              { onSuccess: () => setRForm({ ...rForm, number: '' }) },
            );
          }}
        >
          <input placeholder="Room number" value={rForm.number} onChange={(e) => setRForm({ ...rForm, number: e.target.value })} />
          <select value={rForm.roomTypeId} onChange={(e) => setRForm({ ...rForm, roomTypeId: e.target.value })}>
            <option value="">Room type…</option>
            {activeTypes.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <input placeholder="Block / floor (optional)" value={rForm.floorOrBlock} onChange={(e) => setRForm({ ...rForm, floorOrBlock: e.target.value })} />
          <button className="btn btn-primary" disabled={!rForm.number || !rForm.roomTypeId}>Add room</button>
        </form>
      </section>

      <section className="panel">
        <h3>Rate plans (seasons & meal plans)</h3>
        <p className="muted small">A rate plan applies when the guest's arrival date falls inside its dates. Without one, the room type's base rate is used.</p>
        <table className="table">
          <thead>
            <tr>
              <th>Room type</th>
              <th>Name</th>
              <th>Meal plan</th>
              <th>Valid</th>
              <th className="right">Rate / night</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {plans.data?.map((p) => (
              <tr key={p.id} className={p.validTo < today ? 'inactive' : ''}>
                <td>{types.data?.find((t) => t.id === p.roomTypeId)?.name ?? '—'}</td>
                <td>{p.name}</td>
                <td>{MEAL_PLAN_LABELS[p.mealPlan]}</td>
                <td className="nowrap">
                  {formatDate(p.validFrom)} – {formatDate(p.validTo)}
                </td>
                <td className="right"><Money value={p.nightlyRate} /></td>
                <td className="right">
                  <button className="btn btn-small btn-danger" onClick={() => m.mutate({ method: 'DELETE', path: `/rate-plans/${p.id}` })}>Delete</button>
                </td>
              </tr>
            ))}
            {plans.data?.length === 0 && (
              <tr>
                <td colSpan={6} className="muted small">No rate plans — base rates apply.</td>
              </tr>
            )}
          </tbody>
        </table>
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            m.mutate(
              { method: 'POST', path: '/rate-plans', body: { ...pForm, nightlyRate: Number(pForm.nightlyRate) } },
              { onSuccess: () => setPForm({ ...pForm, name: '', nightlyRate: '' }) },
            );
          }}
        >
          <select value={pForm.roomTypeId} onChange={(e) => setPForm({ ...pForm, roomTypeId: e.target.value })}>
            <option value="">Room type…</option>
            {activeTypes.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <input placeholder="Name (e.g. High season BB)" value={pForm.name} onChange={(e) => setPForm({ ...pForm, name: e.target.value })} />
          <select value={pForm.mealPlan} onChange={(e) => setPForm({ ...pForm, mealPlan: e.target.value as MealPlan })}>
            {MEAL_PLANS.map((mp) => (
              <option key={mp} value={mp}>{MEAL_PLAN_LABELS[mp]}</option>
            ))}
          </select>
          <input type="date" value={pForm.validFrom} onChange={(e) => setPForm({ ...pForm, validFrom: e.target.value })} />
          <input type="date" value={pForm.validTo} min={pForm.validFrom} onChange={(e) => setPForm({ ...pForm, validTo: e.target.value })} />
          <input className="num-input" type="number" min={0} placeholder="Rate" value={pForm.nightlyRate} onChange={(e) => setPForm({ ...pForm, nightlyRate: e.target.value })} />
          <button className="btn btn-primary" disabled={!pForm.roomTypeId || !pForm.name || pForm.nightlyRate === ''}>Add rate plan</button>
        </form>
      </section>
    </div>
  );
}
