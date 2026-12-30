import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { formatDate, formatMoney, ORDER_TYPE_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_METHODS, type AuthUser, type BillDto, type PaymentMethodName } from '@tev/shared';
import { errorText, get, send } from '../../api';
import { Money, useSettings } from '../frontdesk/common';
import { BillBadge, clock, posKey, printReceipt, useInHouse } from './common';
import { ReasonDialog } from './OrderPage';

const isManager = (u: AuthUser) => u.role === 'owner' || u.role === 'manager';

/** One bill: totals, payments, post to room, discount, print, void. */
export function BillView({ billId, user, defaultReservationId, onClose }: { billId: string; user: AuthUser; defaultReservationId?: string; onClose: () => void }) {
  const qc = useQueryClient();
  const settings = useSettings();
  const bill = useQuery({ queryKey: posKey('bill', billId), queryFn: () => get<BillDto>(`/bills/${billId}`) });
  const [panel, setPanel] = useState<'pay' | 'room' | 'discount' | 'refund' | null>('pay');
  const [voiding, setVoiding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const run = useMutation({
    mutationFn: (fn: () => Promise<BillDto>) => fn(),
    onSuccess: (b) => {
      qc.setQueryData(posKey('bill', billId), b);
      void qc.invalidateQueries({ queryKey: ['pos'], predicate: (q) => q.queryKey[1] !== 'bill' && q.queryKey[1] !== 'menu' });
      void qc.invalidateQueries({ queryKey: ['pms'] });
      setError(null);
    },
    onError: (e) => setError(errorText(e)),
  });

  const print = async () => {
    setNotice(null);
    try {
      await printReceipt(billId);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const b = bill.data;
  const s = settings.data;
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet bill-sheet" onClick={(e) => e.stopPropagation()}>
        {!b ? (
          <p className="muted">{bill.error ? errorText(bill.error) : 'Loading…'}</p>
        ) : (
          <>
            <div className="page-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  Bill {b.number} <BillBadge status={b.status} />
                </h3>
                <div className="small muted">
                  {formatDate(b.businessDate)} {clock(b.createdAt)} ·{' '}
                  {b.orders.map((o) => `#${o.number} ${o.tableLabel ? `Table ${o.tableLabel}` : ORDER_TYPE_LABELS[o.type]}`).join(', ')}
                  {b.createdBy ? ` · ${b.createdBy}` : ''}
                </div>
              </div>
              <div className="row">
                <button className="btn" onClick={() => void print()}>Print</button>
                <button className="btn btn-ghost" onClick={onClose}>Close</button>
              </div>
            </div>

            <table className="table">
              <tbody>
                {b.lines.map((l) => (
                  <tr key={l.orderItemId}>
                    <td className="nowrap">{l.quantity}×</td>
                    <td>
                      {l.name}
                      {l.modifiers.length > 0 && <div className="small muted">+ {l.modifiers.join(', ')}</div>}
                    </td>
                    <td className="right">
                      <Money value={l.amount} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <Row label="Subtotal" value={b.subtotal} />
                {Number(b.discount) > 0 && <Row label={`Discount${b.discountReason ? ` (${b.discountReason})` : ''}`} value={`-${b.discount}`} />}
                {Number(b.serviceCharge) > 0 && <Row label={`Service charge ${s?.service_charge_pct ?? ''}%`} value={b.serviceCharge} />}
                {Number(b.taxes.sscl) > 0 && <Row label={`SSCL ${s?.sscl_pct ?? ''}%`} value={b.taxes.sscl} />}
                {Number(b.taxes.vat) > 0 && <Row label={`VAT ${s?.vat_pct ?? ''}%`} value={b.taxes.vat} />}
                <Row label="Total" value={b.total} strong />
                {b.payments.map((p) => (
                  <Row
                    key={p.id}
                    label={`${Number(p.amount) < 0 ? 'Refund' : 'Paid'} · ${PAYMENT_METHOD_LABELS[p.method]}${p.currency !== 'LKR' ? ` (${p.currency} ${formatMoney(p.amount)} @ ${p.fxRate})` : ''}${p.reference ? ` · ${p.reference}` : ''}`}
                    value={`${-Number(p.amountLkr)}`}
                  />
                ))}
                {b.status === 'posted_to_room' && b.postedTo && <Row label={`Charged to ${b.postedTo.code} · ${b.postedTo.guestName}`} value={`${Number(b.paid) - Number(b.total)}`} />}
                {b.status !== 'void' && b.status !== 'posted_to_room' && <Row label="Balance due" value={b.due} strong />}
              </tfoot>
            </table>
            {b.status === 'void' && <div className="note">Void: {b.voidReason}</div>}
            {error && <div className="error">{error}</div>}
            {notice && <div className="note">{notice}</div>}

            {b.status === 'open' && (
              <>
                <div className="seg" style={{ marginTop: 14 }}>
                  <button className={panel === 'pay' ? 'on' : ''} onClick={() => setPanel('pay')}>Take payment</button>
                  <button className={panel === 'room' ? 'on' : ''} onClick={() => setPanel('room')}>Charge to room</button>
                  {!b.payments.length && <button className={panel === 'discount' ? 'on' : ''} onClick={() => setPanel('discount')}>Discount</button>}
                </div>
                {panel === 'pay' && <PayForm due={Number(b.due)} busy={run.isPending} onPay={(body) => run.mutate(() => send<BillDto>('POST', `/bills/${b.id}/payments`, body))} />}
                {panel === 'room' && (
                  <RoomForm defaultReservationId={defaultReservationId} busy={run.isPending} onPost={(reservationId) => run.mutate(() => send<BillDto>('POST', `/bills/${b.id}/post-to-room`, { reservationId }))} />
                )}
                {panel === 'discount' && (
                  <DiscountForm bill={b} limit={s?.discount_limit_pct ?? 0} manager={isManager(user)} busy={run.isPending} onSave={(discount, discountReason) => run.mutate(() => send<BillDto>('PATCH', `/bills/${b.id}`, { discount, discountReason }))} />
                )}
              </>
            )}

            {isManager(user) && b.status !== 'void' && (
              <div className="row" style={{ marginTop: 14 }}>
                {Number(b.paid) > 0 && (
                  <button className="btn btn-small" onClick={() => setPanel(panel === 'refund' ? 'pay' : 'refund')}>
                    Refund…
                  </button>
                )}
                {Number(b.paid) === 0 && (
                  <button className="btn btn-small btn-danger" onClick={() => setVoiding(true)}>
                    Void bill
                  </button>
                )}
                {Number(b.paid) > 0 && <span className="muted small">Refund the payments to void this bill.</span>}
              </div>
            )}
            {panel === 'refund' && isManager(user) && (
              <PayForm
                refund
                due={Number(b.paid)}
                busy={run.isPending}
                onPay={(body) => {
                  setPanel(null);
                  run.mutate(() => send<BillDto>('POST', `/bills/${b.id}/payments`, { ...body, amount: -Math.abs(body.amount) }));
                }}
              />
            )}
          </>
        )}
        {voiding && b && (
          <ReasonDialog
            title={`Void bill ${b.number}`}
            hint={b.status === 'posted_to_room' ? 'The charge on the guest folio is reversed too.' : 'The items can then be billed again.'}
            onClose={() => setVoiding(false)}
            onConfirm={(reason) => {
              setVoiding(false);
              run.mutate(() => send<BillDto>('POST', `/bills/${b.id}/void`, { reason }));
            }}
          />
        )}
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <tr className={strong ? 'strong-row' : ''}>
      <td />
      <td>{label}</td>
      <td className="right">
        <Money value={value} />
      </td>
    </tr>
  );
}

interface PayBody {
  method: PaymentMethodName;
  amount: number;
  currency: string;
  fxRate?: number | null;
  reference?: string | null;
}

function PayForm({ due, busy, refund, onPay }: { due: number; busy: boolean; refund?: boolean; onPay: (b: PayBody) => void }) {
  const [method, setMethod] = useState<PaymentMethodName>('cash');
  const [currency, setCurrency] = useState('LKR');
  const [fx, setFx] = useState('');
  const [amount, setAmount] = useState(due ? due.toFixed(2) : '');
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const lkr = currency === 'LKR' ? Number(amount) : Number(amount) * Number(fx || 0);
  const change = method === 'cash' && currency === 'LKR' && Number(tendered) > Number(amount) ? Number(tendered) - Number(amount) : 0;
  const valid = Number(amount) > 0 && (currency === 'LKR' || Number(fx) > 0) && (refund || lkr <= due + 0.005);
  return (
    <div className="pay-form">
      <div className="form-grid">
        <label className="field">
          Method
          <select value={method} onChange={(e) => setMethod(e.target.value as PaymentMethodName)}>
            {PAYMENT_METHODS.filter((m) => m !== 'ota_prepaid').map((m) => (
              <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>
            ))}
          </select>
        </label>
        <label className="field">
          Currency
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {['LKR', 'USD', 'EUR', 'GBP'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        {currency !== 'LKR' && (
          <label className="field">
            Rate (LKR per {currency})
            <input type="number" min={0} value={fx} onChange={(e) => setFx(e.target.value)} />
          </label>
        )}
        <label className="field">
          {refund ? 'Refund amount' : 'Amount'} ({currency})
          <input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        {!refund && method === 'cash' && currency === 'LKR' && (
          <label className="field">
            Cash given
            <input type="number" min={0} value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder="for change" />
          </label>
        )}
        {method !== 'cash' && (
          <label className="field">
            Reference
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="slip / transfer no." />
          </label>
        )}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        {change > 0 && (
          <span className="change">
            Change: <Money value={change} />
          </span>
        )}
        {currency !== 'LKR' && Number(fx) > 0 && (
          <span className="muted small">
            = <Money value={lkr} currency="LKR" />
          </span>
        )}
        {!refund && lkr > due + 0.005 && <span className="warn-text small">More than is due — give change instead.</span>}
        <div className="spacer" />
        <button
          className={`btn btn-primary ${refund ? 'btn-danger' : ''}`}
          disabled={busy || !valid}
          onClick={() => onPay({ method, amount: Number(amount), currency, fxRate: currency === 'LKR' ? null : Number(fx), reference: reference.trim() || null })}
        >
          {refund ? 'Record refund' : `Record ${PAYMENT_METHOD_LABELS[method].toLowerCase()} payment`}
        </button>
      </div>
    </div>
  );
}

function RoomForm({ defaultReservationId, busy, onPost }: { defaultReservationId?: string; busy: boolean; onPost: (reservationId: string) => void }) {
  const guests = useInHouse();
  const [pick, setPick] = useState(defaultReservationId ?? '');
  return (
    <div className="pay-form">
      {guests.data && !guests.data.length ? (
        <p className="muted">No guests are checked in.</p>
      ) : (
        <div className="row">
          <select value={pick} onChange={(e) => setPick(e.target.value)} className="spacer">
            <option value="">Choose a room…</option>
            {guests.data?.map((g) => (
              <option key={g.reservationId} value={g.reservationId}>
                Room {g.rooms.join(', ')} · {g.guestName} ({g.code})
              </option>
            ))}
          </select>
          <button className="btn btn-primary" disabled={busy || !pick} onClick={() => onPost(pick)}>
            Charge to room
          </button>
        </div>
      )}
      <p className="muted small">The amount due is added to the guest's folio and paid at check-out.</p>
    </div>
  );
}

function DiscountForm({ bill, limit, manager, busy, onSave }: { bill: BillDto; limit: number; manager: boolean; busy: boolean; onSave: (d: number, reason: string | null) => void }) {
  const [amount, setAmount] = useState(Number(bill.discount) ? bill.discount : '');
  const [reason, setReason] = useState(bill.discountReason ?? '');
  const pct = Number(bill.subtotal) ? (Number(amount) / Number(bill.subtotal)) * 100 : 0;
  return (
    <div className="pay-form">
      <div className="form-grid">
        <label className="field">
          Discount (LKR)
          <input type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="field">
          Reason
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <span className={`small ${pct > limit && !manager ? 'warn-text' : 'muted'}`}>
          {pct.toFixed(1)}% of food &amp; drink{pct > limit && !manager ? ` — over ${limit}% needs an owner or manager` : ''}
        </span>
        <div className="spacer" />
        <button className="btn btn-primary" disabled={busy || (Number(amount) > 0 && !reason.trim())} onClick={() => onSave(Number(amount) || 0, reason.trim() || null)}>
          Apply
        </button>
      </div>
    </div>
  );
}
