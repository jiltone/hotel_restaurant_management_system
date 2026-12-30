import { useQuery } from '@tanstack/react-query';
import {
  formatMoney,
  localDate,
  type ReservationStatus,
  type RoomStatus,
  type Settings,
} from '@tev/shared';
import { get } from '../../api';

/** Every Phase 2 query key starts with 'pms' so one realtime event can refresh them all. */
export const pmsKey = (...parts: unknown[]) => ['pms', ...parts];

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => get<Settings>('/settings'), staleTime: 60_000 });
}

/** Business "today" in the property's timezone. */
export function useToday() {
  const s = useSettings();
  return localDate(s.data?.timezone ?? 'Asia/Colombo');
}

export function Money({ value, currency }: { value: string | number | null | undefined; currency?: string }) {
  const n = Number(value ?? 0);
  return (
    <span className={`money ${n < 0 ? 'neg' : ''}`}>
      {currency ? `${currency} ` : ''}
      {formatMoney(value)}
    </span>
  );
}

const STATUS_LABEL: Record<ReservationStatus, string> = {
  tentative: 'Tentative',
  confirmed: 'Confirmed',
  checked_in: 'In house',
  checked_out: 'Checked out',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

export function StatusBadge({ status }: { status: ReservationStatus }) {
  return <span className={`badge badge-${status}`}>{STATUS_LABEL[status]}</span>;
}

export const ROOM_STATUS_LABEL: Record<RoomStatus, string> = {
  clean: 'Clean',
  dirty: 'Dirty',
  inspected: 'Inspected',
  out_of_order: 'Out of order',
};

export function RoomStatusBadge({ status }: { status: RoomStatus }) {
  return <span className={`badge room-${status}`}>{ROOM_STATUS_LABEL[status]}</span>;
}
