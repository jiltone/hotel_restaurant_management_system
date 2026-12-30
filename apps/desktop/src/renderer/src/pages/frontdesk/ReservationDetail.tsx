import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import logo from '../../assets/logo-tag.png';
import {
  addDays,
  formatDate,
  MANUAL_CHARGE_KINDS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  SOURCE_LABELS,
  type AuthUser,
  formatMoney,
  type AvailabilityDto,
  type CheckOutPreviewDto,
  type FolioDto,
  type InvoiceDto,
  type PaymentMethodName,
  type ReservationDto,
} from '@tev/shared';
import { errorText, get, send } from '../../api';
import { useNav } from '../../nav';
import { Money, pmsKey, RoomStatusBadge, StatusBadge, useSettings, useToday } from './common';

const isManager = (u: AuthUser) => u.role === 'owner' || u.role === 'manager';

export function ReservationDetail({ user }: { user: AuthUser }) {
  const nav = useNav();
  const qc = useQueryClient();
  const id = nav.params.id;
  const today = useToday();
  const r = useQuery({ queryKey: pmsKey('reservation', id), queryFn: () => get<ReservationDto>(`/reservations/${id}`), enabled: !!id });
  const [dialog, setDialog] = useState<null | 'cancel' | 'no-show' | 'checkout' | 'dates' | 'invoice'>(null);
  const [reason, setReason] = useState('');
  const [dates, setDates] = useState({ arrival: '', departure: '' });

  const refresh = () => void qc.invalidateQueries({ queryKey: ['pms'] });
  const act = useMutation({
    mutationFn: ({ path, body, method = 'POST' }: { path: string; body?: unknown; method?: 'POST' | 'PATCH' }) =>
      send<ReservationDto>(method, `/reservations/${id}${path}`, body ?? {}),
    onSuccess: () => {
      setDialog(null);
      setReason('');
      refresh();
    },
  });

  if (!id) return <div className="muted">No reservation selected.</div>;
  if (r.error) return <div className="error">{errorText(r.error)}</div>;
  if (!r.data) return <div className="muted">Loading…</div>;
  const res = r.data;
  const open = res.status === 'confirmed' || res.status === 'tentative';
  const inHouse = res.status === 'checked_in';
  const canCheckIn = open && res.arrival <= today && res.departure > today;

  return (
    <div>
      <div className="page-head">
        <div>
          <button className="link small" onClick={() => nav.go('reservations')}>← Reservations</button>
          <h2>
            {res.guest.fullName} <span className="muted">{res.code}</span> <StatusBadge status={res.status} />
          </h2>
          <div className="muted">
            {formatDate(res.arrival)} → {formatDate(res.departure)} · {res.nights} night(s) · {res.adults} adult(s)
            {res.children ? `, ${res.children} child(ren)` : ''} · {SOURCE_LABELS[res.source]}
            {res.externalRef ? ` #${res.externalRef}` : ''}
          </div>
        </div>
        <div className="row wrap">
          {open && (
            <button className="btn btn-primary" disabled={!canCheckIn || act.isPending} title={canCheckIn ? '' : 'Only on or after the arrival date'} onClick={() => act.mutate({ path: '/check-in' })}>
              Check in
            </button>
          )}
          {inHouse && (
            <button className="btn btn-primary" disabled={act.isPending} onClick={() => setDialog('checkout')}>
              Check out
            </button>
          )}
          {(open || inHouse) && (
            <button className="btn" onClick={() => { setDates({ arrival: res.arrival, departure: res.departure }); setDialog('dates'); }}>Change dates</button>
          )}
          {open && <button className="btn btn-danger" onClick={() => setDialog('cancel')}>Cancel booking</button>}
          {open && res.arrival <= today && <button className="btn btn-danger" onClick={() => setDialog('no-show')}>No-show</button>}
          {res.folio && <button className="btn" onClick={() => setDialog('invoice')}>Invoice</button>}
        </div>
      </div>
      {act.error && <div className="error">{errorText(act.error)}</div>}
      {res.cancelReason && <div className="note">Reason: {res.cancelReason}</div>}

      {dialog === 'cancel' || dialog === 'no-show' ? (
        <div className="dialog">
          <strong>{dialog === 'cancel' ? 'Cancel this booking?' : 'Mark as no-show?'}</strong>
          <input autoFocus placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1 }} />
          <button
            className="btn btn-primary"
            disabled={reason.trim().length < 3 || act.isPending}
            onClick={() => act.mutate({ path: dialog === 'cancel' ? '/cancel' : '/no-show', body: { reason } })}
          >
            Confirm
          </button>
          <button className="btn" onClick={() => setDialog(null)}>Back</button>
        </div>
      ) : null}
      {dialog === 'checkout' && res.folio && (
        <CheckOutPanel
          res={res}
          folioId={res.folio.id}
          manager={isManager(user)}
          onDone={() => {
            setDialog(null);
            refresh();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'dates' && (
        <div className="dialog">
          <label className="row small">
            Arrival
            <input type="date" value={dates.arrival} disabled={inHouse} onChange={(e) => setDates({ ...dates, arrival: e.target.value })} />
          </label>
          <label className="row small">
            Departure
            <input type="date" value={dates.departure} min={addDays(dates.arrival, 1)} onChange={(e) => setDates({ ...dates, departure: e.target.value })} />
          </label>
          <button
            className="btn btn-primary"
            disabled={dates.departure <= dates.arrival || act.isPending}
            onClick={() => act.mutate({ method: 'PATCH', path: '', body: inHouse ? { departure: dates.departure } : dates })}
          >
            Save dates
          </button>
          <button className="btn" onClick={() => setDialog(null)}>Back</button>
        </div>
      )}

      <div className="grid-2">
        <div className="panel">
          <h3>Rooms</h3>
          {res.rooms.map((rr) => (
            <RoomLine key={rr.id} res={res} rr={rr} onDone={refresh} />
          ))}
        </div>
        <div className="panel">
          <h3>Guest</h3>
          <div>
            <strong>{res.guest.fullName}</strong>
          </div>
          <div className="muted small">
            {[res.guest.phone, res.guest.email, res.guest.country, res.guest.passportOrNic].filter(Boolean).join(' · ') || 'No contact details'}
          </div>
          {res.guest.notes && <div className="note">{res.guest.notes}</div>}
          {res.specialRequests && <div className="note">Requests: {res.specialRequests}</div>}
          <div className="muted small" style={{ marginTop: 8 }}>
            {res.checkedInAt && <>Checked in {new Date(res.checkedInAt).toLocaleString()}. </>}
            {res.checkedOutAt && <>Checked out {new Date(res.checkedOutAt).toLocaleString()}.</>}
          </div>
        </div>
      </div>

      {res.folio && <Folio folioId={res.folio.id} user={user} />}
      {dialog === 'invoice' && res.folio && <Invoice folioId={res.folio.id} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** Dry-runs check-out (posting any unbilled nights) so staff see the final balance first. */
function CheckOutPanel({
  res,
  folioId,
  manager,
  onDone,
  onClose,
}: {
  res: ReservationDto;
  folioId: string;
  manager: boolean;
  onDone: () => void;
  onClose: () => void;
}) {
  const preview = useQuery({
    queryKey: pmsKey('checkout-preview', res.id),
    queryFn: () => get<CheckOutPreviewDto>(`/reservations/${res.id}/check-out-preview`),
    staleTime: 0,
  });
  const [method, setMethod] = useState<PaymentMethodName>('cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const run = useMutation({
    mutationFn: async (mode: 'pay' | 'plain' | 'override') => {
      const due = Number(preview.data!.balance);
      if (mode === 'pay') await send('POST', `/folios/${folioId}/payments`, { method, amount: due, currency: 'LKR', reference: reference || null });
      return send<ReservationDto>('POST', `/reservations/${res.id}/check-out`, mode === 'override' ? { override: true, reason } : {});
    },
    onSuccess: onDone,
    onError: () => void preview.refetch(),
  });

  const p = preview.data;
  const due = Number(p?.balance ?? 0);
  return (
    <div className="dialog checkout">
      {preview.error && <div className="error">{errorText(preview.error)}</div>}
      {!p && !preview.error && <span className="muted">Working out the final bill…</span>}
      {p && (
        <div className="checkout-body">
          <div>
            <strong>Check out {res.guest.fullName}</strong>
            <div className="muted small">
              Departure {formatDate(p.departure)}
              {p.departure < res.departure ? ' (early — the stay is shortened)' : ''}
              {p.nightsToPost > 0 ? ` · ${p.nightsToPost} room night(s) will be posted now` : ''}
            </div>
          </div>
          <div className={`balance ${due > 0 ? 'due' : due < 0 ? 'credit' : 'zero'}`}>
            {due > 0 ? 'To pay' : due < 0 ? 'Guest in credit' : 'Nothing due'} <Money value={Math.abs(due)} currency={p.currency} />
          </div>
          <div className="row wrap">
            {due === 0 && (
              <button className="btn btn-primary" disabled={run.isPending} onClick={() => run.mutate('plain')}>Confirm check-out</button>
            )}
            {due > 0 && (
              <>
                <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethodName)}>
                  {PAYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
                  ))}
                </select>
                <input placeholder="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} />
                <button className="btn btn-primary" disabled={run.isPending} onClick={() => run.mutate('pay')}>
                  Take {p.currency} {formatMoney(due)} & check out
                </button>
              </>
            )}
            {due < 0 && <span className="muted small">Record a refund in the folio first{manager ? ', or override below' : ' (ask a manager)'}.</span>}
          </div>
          {due !== 0 && manager && (
            <div className="row wrap">
              <input placeholder="Reason to check out with a balance" value={reason} onChange={(e) => setReason(e.target.value)} style={{ flex: 1 }} />
              <button className="btn btn-danger" disabled={reason.trim().length < 3 || run.isPending} onClick={() => run.mutate('override')}>
                Override & check out
              </button>
            </div>
          )}
          {due > 0 && !manager && <div className="muted small">Paying by another method or in foreign currency? Record it in the folio below, then check out.</div>}
          {run.error && <div className="error">{errorText(run.error)}</div>}
        </div>
      )}
      <button className="btn" onClick={onClose}>Close</button>
    </div>
  );
}

function RoomLine({ res, rr, onDone }: { res: ReservationDto; rr: ReservationDto['rooms'][number]; onDone: () => void }) {
  const editable = res.status === 'confirmed' || res.status === 'tentative' || res.status === 'checked_in';
  const [picking, setPicking] = useState(false);
  const avail = useQuery({
    queryKey: pmsKey('availability', rr.startDate, rr.endDate, res.id),
    queryFn: () => get<AvailabilityDto>('/availability', { from: rr.startDate, to: rr.endDate, excludeReservationId: res.id }),
    enabled: picking,
  });
  const assign = useMutation({
    mutationFn: (roomId: string | null) => send('POST', `/reservations/${res.id}/assign-room`, { reservationRoomId: rr.id, roomId }),
    onSuccess: () => {
      setPicking(false);
      onDone();
    },
  });
  const otherLines = new Set(res.rooms.filter((x) => x.id !== rr.id && x.roomId).map((x) => x.roomId));

  return (
    <div className="list-row">
      <div>
        <div>
          {rr.roomNumber ? <strong>Room {rr.roomNumber}</strong> : <strong className="warn-text">No room assigned</strong>} · {rr.roomTypeName}{' '}
          {rr.roomStatus && <RoomStatusBadge status={rr.roomStatus} />}
        </div>
        <div className="muted small">
          {rr.ratePlanName ?? 'Base rate'}
          {rr.mealPlan ? ` (${rr.mealPlan})` : ''} · <Money value={rr.nightlyRate} /> / night · {formatDate(rr.startDate)} → {formatDate(rr.endDate)}
        </div>
        {assign.error && <div className="error">{errorText(assign.error)}</div>}
      </div>
      {editable &&
        (picking ? (
          <span className="row">
            <select defaultValue="" onChange={(e) => e.target.value && assign.mutate(e.target.value)}>
              <option value="" disabled>
                {avail.isLoading ? 'Loading…' : 'Choose a room'}
              </option>
              {avail.data?.roomTypes.map((t) => (
                <optgroup key={t.roomTypeId} label={t.roomTypeId === rr.roomTypeId ? t.name : `${t.name} (change type)`}>
                  {t.freeRooms
                    .filter((f) => !otherLines.has(f.id))
                    .map((f) => (
                      <option key={f.id} value={f.id} disabled={f.id === rr.roomId}>
                        {f.number} — {f.housekeepingStatus.replace('_', ' ')}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            {rr.roomId && res.status !== 'checked_in' && <button className="btn btn-small" onClick={() => assign.mutate(null)}>Unassign</button>}
            <button className="btn btn-small" onClick={() => setPicking(false)}>Close</button>
          </span>
        ) : (
          <button className="btn btn-small" onClick={() => setPicking(true)}>{rr.roomId ? (res.status === 'checked_in' ? 'Move' : 'Change') : 'Assign'}</button>
        ))}
    </div>
  );
}

function Folio({ folioId, user }: { folioId: string; user: AuthUser }) {
  const qc = useQueryClient();
  const settings = useSettings();
  const cur = settings.data?.currency ?? 'LKR';
  const f = useQuery({ queryKey: pmsKey('folio', folioId), queryFn: () => get<FolioDto>(`/folios/${folioId}`) });
  const [charge, setCharge] = useState({ kind: 'other', description: '', quantity: '1', unitPrice: '' });
  const [pay, setPay] = useState({ method: 'cash' as PaymentMethodName, amount: '', currency: 'LKR', fxRate: '', reference: '' });
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const [showVoided, setShowVoided] = useState(false);

  const done = () => void qc.invalidateQueries({ queryKey: ['pms'] });
  const addCharge = useMutation({
    mutationFn: () =>
      send('POST', `/folios/${folioId}/charges`, {
        kind: charge.kind,
        description: charge.description,
        quantity: Number(charge.quantity),
        unitPrice: Number(charge.unitPrice),
      }),
    onSuccess: () => {
      setCharge({ kind: 'other', description: '', quantity: '1', unitPrice: '' });
      done();
    },
  });
  const addPayment = useMutation({
    mutationFn: () =>
      send('POST', `/folios/${folioId}/payments`, {
        method: pay.method,
        amount: Number(pay.amount),
        currency: pay.currency,
        fxRate: pay.currency === 'LKR' ? null : Number(pay.fxRate),
        reference: pay.reference || null,
      }),
    onSuccess: () => {
      setPay({ method: 'cash', amount: '', currency: 'LKR', fxRate: '', reference: '' });
      done();
    },
  });
  const voidCharge = useMutation({
    mutationFn: () => send('POST', `/folios/${folioId}/charges/${voiding!.id}/void`, { reason: voiding!.reason }),
    onSuccess: () => {
      setVoiding(null);
      done();
    },
  });

  if (!f.data) return f.error ? <div className="error">{errorText(f.error)}</div> : null;
  const folio = f.data;
  const writable = folio.status !== 'void' && user.role !== 'waiter';
  const charges = folio.charges.filter((c) => showVoided || !c.voidedAt);
  const balance = Number(folio.totals.balance);

  return (
    <div className="panel">
      <div className="page-head">
        <h3>
          Folio {folio.invoiceNumber && <span className="muted small">Invoice {folio.invoiceNumber}</span>}{' '}
          <span className="badge">{folio.status}</span>
        </h3>
        <div className={`balance ${balance > 0 ? 'due' : balance < 0 ? 'credit' : 'zero'}`}>
          {balance > 0 ? 'Balance due' : balance < 0 ? 'In credit' : folio.status === 'settled' ? 'Settled' : 'Nothing due'}{' '}
          <Money value={Math.abs(balance)} currency={cur} />
        </div>
      </div>

      <table className="table">
        <thead>
          <tr>
            <th>Date</th>
            <th>Description</th>
            <th className="right">Qty</th>
            <th className="right">Price</th>
            <th className="right">Amount</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {charges.length === 0 && (
            <tr>
              <td colSpan={6} className="muted small">
                No charges yet. Room nights are posted by the night audit ({settings.data?.night_audit_time ?? '02:00'}) and at check-out.
              </td>
            </tr>
          )}
          {charges.map((c) => (
            <tr key={c.id} className={c.voidedAt ? 'voided' : ''}>
              <td className="nowrap">{formatDate(c.serviceDate)}</td>
              <td>
                {c.description}
                {c.voidedAt && <div className="small">Void: {c.voidReason}</div>}
              </td>
              <td className="right">{Number(c.quantity)}</td>
              <td className="right"><Money value={c.unitPrice} /></td>
              <td className="right"><Money value={c.amount} /></td>
              <td className="right">
                {!c.voidedAt && isManager(user) && writable && c.kind !== 'service_charge' && c.kind !== 'tax' &&
                  (voiding?.id === c.id ? (
                    <span className="row">
                      <input autoFocus placeholder="Reason" value={voiding.reason} onChange={(e) => setVoiding({ id: c.id, reason: e.target.value })} />
                      <button className="btn btn-small" disabled={voiding.reason.trim().length < 3} onClick={() => voidCharge.mutate()}>Void</button>
                      <button className="btn btn-small" onClick={() => setVoiding(null)}>×</button>
                    </span>
                  ) : (
                    <button className="btn btn-small btn-danger" onClick={() => setVoiding({ id: c.id, reason: '' })}>Void</button>
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4} className="right">
              <button className="link small" onClick={() => setShowVoided(!showVoided)}>{showVoided ? 'Hide' : 'Show'} voided</button> · Total charges
            </td>
            <td className="right"><strong><Money value={folio.totals.charges} /></strong></td>
            <td />
          </tr>
        </tfoot>
      </table>
      {voidCharge.error && <div className="error">{errorText(voidCharge.error)}</div>}

      {writable && (
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); addCharge.mutate(); }}>
          <select value={charge.kind} onChange={(e) => setCharge({ ...charge, kind: e.target.value })}>
            {MANUAL_CHARGE_KINDS.map((k) => (
              <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>
            ))}
          </select>
          <input placeholder="Description" value={charge.description} onChange={(e) => setCharge({ ...charge, description: e.target.value })} />
          <input className="num-input" type="number" min={1} step="any" value={charge.quantity} onChange={(e) => setCharge({ ...charge, quantity: e.target.value })} />
          <input className="num-input" type="number" min={0} step="any" placeholder="Unit price" value={charge.unitPrice} onChange={(e) => setCharge({ ...charge, unitPrice: e.target.value })} />
          <button className="btn" disabled={!charge.description || charge.unitPrice === '' || addCharge.isPending}>Add charge</button>
        </form>
      )}
      {addCharge.error && <div className="error">{errorText(addCharge.error)}</div>}

      <h4>Payments</h4>
      <table className="table">
        <tbody>
          {folio.payments.length === 0 && (
            <tr>
              <td className="muted small">No payments yet.</td>
            </tr>
          )}
          {folio.payments.map((p) => (
            <tr key={p.id}>
              <td className="nowrap">{new Date(p.receivedAt).toLocaleString()}</td>
              <td>
                {PAYMENT_METHOD_LABELS[p.method]}
                {p.reference ? ` · ${p.reference}` : ''}
                {Number(p.amount) < 0 && <span className="tag">refund</span>}
              </td>
              <td className="right">
                {p.currency !== 'LKR' && (
                  <span className="muted small">
                    {p.currency} {p.amount} @ {p.fxRate} ={' '}
                  </span>
                )}
                <Money value={p.amountLkr} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {writable && (
        <form className="inline-form" onSubmit={(e) => { e.preventDefault(); addPayment.mutate(); }}>
          <select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as PaymentMethodName })}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
            ))}
          </select>
          <select value={pay.currency} onChange={(e) => setPay({ ...pay, currency: e.target.value })}>
            {['LKR', 'USD', 'EUR', 'GBP'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <input className="num-input" type="number" step="any" placeholder="Amount" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
          {pay.currency !== 'LKR' && (
            <input className="num-input" type="number" step="any" placeholder="LKR rate" value={pay.fxRate} onChange={(e) => setPay({ ...pay, fxRate: e.target.value })} />
          )}
          <input placeholder="Reference (slip / transfer)" value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value })} />
          {balance > 0 && pay.currency === 'LKR' && (
            <button type="button" className="btn btn-small" onClick={() => setPay({ ...pay, amount: String(balance) })}>Pay balance</button>
          )}
          <button
            className="btn btn-primary"
            disabled={!pay.amount || Number(pay.amount) === 0 || (pay.currency !== 'LKR' && !pay.fxRate) || addPayment.isPending}
          >
            Record payment
          </button>
        </form>
      )}
      {addPayment.error && <div className="error">{errorText(addPayment.error)}</div>}
      {isManager(user) && writable && <div className="muted small">Enter a negative amount to record a refund.</div>}
    </div>
  );
}

function Invoice({ folioId, onClose }: { folioId: string; onClose: () => void }) {
  const inv = useQuery({ queryKey: pmsKey('invoice', folioId), queryFn: () => get<InvoiceDto>(`/folios/${folioId}/invoice`) });
  if (!inv.data) return null;
  const d = inv.data;
  return (
    <div className="overlay" onClick={onClose}>
      <div className="invoice print-area" onClick={(e) => e.stopPropagation()}>
        <div className="invoice-head">
          <div className="invoice-brand">
            <img className="invoice-logo" src={logo} alt="" />
            <h2>{d.propertyName}</h2>
          </div>
          <div className="right">
            <h3>{d.invoiceNumber ? `Invoice ${d.invoiceNumber}` : 'Pro-forma invoice'}</h3>
            <div className="small">{new Date(d.issuedAt).toLocaleDateString('en-GB')}</div>
          </div>
        </div>
        <div className="invoice-meta">
          <div>
            <strong>{d.guest.fullName}</strong>
            <div className="small">{[d.guest.phone, d.guest.email, d.guest.country].filter(Boolean).join(' · ')}</div>
          </div>
          <div className="right small">
            Booking {d.reservation.code}
            <br />
            {formatDate(d.reservation.arrival)} → {formatDate(d.reservation.departure)} ({d.reservation.nights} night(s))
            <br />
            Room(s): {d.reservation.rooms.join(', ')}
          </div>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th className="right">Amount ({d.currency})</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id}>
                <td className="nowrap">{formatDate(l.serviceDate)}</td>
                <td>
                  {l.description}
                  {Number(l.quantity) !== 1 ? ` × ${Number(l.quantity)}` : ''}
                </td>
                <td className="right"><Money value={l.amount} /></td>
              </tr>
            ))}
            <tr>
              <td colSpan={2} className="right"><strong>Total</strong></td>
              <td className="right"><strong><Money value={d.totals.charges} /></strong></td>
            </tr>
            {d.payments.map((p) => (
              <tr key={p.id}>
                <td className="nowrap">{new Date(p.receivedAt).toLocaleDateString('en-GB')}</td>
                <td>
                  {Number(p.amount) < 0 ? 'Refund' : 'Payment'} — {PAYMENT_METHOD_LABELS[p.method]}
                  {p.currency !== 'LKR' ? ` (${p.currency} ${p.amount})` : ''}
                </td>
                <td className="right"><Money value={-Number(p.amountLkr)} /></td>
              </tr>
            ))}
            <tr>
              <td colSpan={2} className="right"><strong>Balance</strong></td>
              <td className="right"><strong><Money value={d.totals.balance} /></strong></td>
            </tr>
          </tbody>
        </table>
        <p className="small muted center-text">Thank you for staying with us.</p>
        <div className="row no-print" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={onClose}>Close</button>
          <button className="btn btn-primary" onClick={() => window.print()}>Print</button>
        </div>
      </div>
    </div>
  );
}
