import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { BILL_STATUS_LABELS, BILL_STATUSES, type AuthUser, type BillStatus, type BillSummaryDto } from '@tev/shared';
import { get } from '../../api';
import { Money, useToday } from '../frontdesk/common';
import { BillView } from './BillView';
import { BillBadge, clock, posKey } from './common';

export function Bills({ user }: { user: AuthUser }) {
  const today = useToday();
  const [date, setDate] = useState<string | null>(null);
  const [status, setStatus] = useState<'all' | BillStatus>('all');
  const [open, setOpen] = useState<string | null>(null);
  const day = date ?? today;
  const bills = useQuery({ queryKey: posKey('bills', day, status), queryFn: () => get<BillSummaryDto[]>('/bills', { date: day, status }) });

  const live = (bills.data ?? []).filter((b) => b.status !== 'void');
  const sum = (pred: (b: BillSummaryDto) => boolean) => live.filter(pred).reduce((s, b) => s + Number(b.total), 0);

  return (
    <div>
      <div className="page-head">
        <div>
          <h2>Bills</h2>
          <div className="muted">Restaurant bills by business date</div>
        </div>
        <div className="row">
          <input type="date" value={day} onChange={(e) => setDate(e.target.value || null)} />
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="all">All</option>
            {BILL_STATUSES.map((s) => (
              <option key={s} value={s}>{BILL_STATUS_LABELS[s]}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="cards">
        <div className="card">
          <div className="card-label">Bills</div>
          <div className="card-value">{live.length}</div>
        </div>
        <div className="card">
          <div className="card-label">Paid</div>
          <div className="card-value"><Money value={sum((b) => b.status === 'paid')} /></div>
        </div>
        <div className="card">
          <div className="card-label">Charged to rooms</div>
          <div className="card-value"><Money value={sum((b) => b.status === 'posted_to_room')} /></div>
        </div>
        <div className="card">
          <div className="card-label">Unpaid</div>
          <div className={`card-value ${sum((b) => b.status === 'open') > 0 ? 'warn' : ''}`}>
            <Money value={live.filter((b) => b.status === 'open').reduce((s, b) => s + Number(b.due), 0)} />
          </div>
        </div>
      </div>

      <h3>
        {bills.data?.length ?? 0} bill{bills.data?.length === 1 ? '' : 's'}
      </h3>
      {bills.data && !bills.data.length ? (
        <p className="muted">No bills on this day.</p>
      ) : (
        <table className="table clickable">
          <thead>
            <tr>
              <th>Bill</th>
              <th>Time</th>
              <th>Where</th>
              <th>Orders</th>
              <th className="right">Total</th>
              <th className="right">Due</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {bills.data?.map((b) => (
              <tr key={b.id} onClick={() => setOpen(b.id)} className={b.status === 'void' ? 'voided' : ''}>
                <td><b>{b.number}</b></td>
                <td>{clock(b.createdAt)}</td>
                <td>{b.tables.join(', ')}</td>
                <td>{b.orderNumbers.map((n) => `#${n}`).join(' ')}</td>
                <td className="right"><Money value={b.total} /></td>
                <td className="right">{Number(b.due) > 0 ? <Money value={b.due} /> : '—'}</td>
                <td><BillBadge status={b.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && <BillView billId={open} user={user} onClose={() => setOpen(null)} />}
    </div>
  );
}
