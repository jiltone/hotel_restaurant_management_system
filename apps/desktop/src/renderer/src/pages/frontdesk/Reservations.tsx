import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { addDays, RESERVATION_STATUSES, type ReservationStatus, type ReservationSummaryDto } from '@tev/shared';
import { errorText, get } from '../../api';
import { useNav } from '../../nav';
import { pmsKey, useToday } from './common';
import { ResTable } from './FrontDesk';

const LABEL: Record<ReservationStatus, string> = {
  tentative: 'Tentative',
  confirmed: 'Confirmed',
  checked_in: 'In house',
  checked_out: 'Checked out',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

export function Reservations() {
  const nav = useNav();
  const today = useToday();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ReservationStatus | ''>('');
  const [range, setRange] = useState<'upcoming' | 'all'>('upcoming');
  const query = {
    ...(q.trim() ? { q: q.trim() } : {}),
    ...(status ? { status } : {}),
    ...(range === 'upcoming' && !q.trim() ? { from: today, to: addDays(today, 90) } : {}),
  };
  const list = useQuery({ queryKey: pmsKey('reservations', query), queryFn: () => get<ReservationSummaryDto[]>('/reservations', query) });

  return (
    <div>
      <div className="page-head">
        <h2>Reservations</h2>
        <button className="btn btn-primary" onClick={() => nav.go('new-reservation')}>+ New reservation</button>
      </div>
      <div className="inline-form">
        <input placeholder="Search code, guest, phone or OTA ref…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 320 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value as ReservationStatus | '')}>
          <option value="">Any status</option>
          {RESERVATION_STATUSES.map((s) => (
            <option key={s} value={s}>{LABEL[s]}</option>
          ))}
        </select>
        <select value={range} onChange={(e) => setRange(e.target.value as 'upcoming' | 'all')}>
          <option value="upcoming">Current & next 90 days</option>
          <option value="all">All dates (latest first)</option>
        </select>
      </div>
      {list.error && <div className="error">{errorText(list.error)}</div>}
      {list.data && <ResTable items={list.data} onOpen={(id) => nav.go('reservation', { id })} />}
    </div>
  );
}
