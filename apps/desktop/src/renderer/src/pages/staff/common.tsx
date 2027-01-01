import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { localDate, localTime, zonedInstant, type AuthUser, type StaffDto } from '@tev/shared';
import { errorText, get } from '../../api';
import { useSettings } from '../frontdesk/common';

/** Every Phase 5 query key starts with 'staff' so one realtime event refreshes them all. */
export const staffKey = (...parts: unknown[]) => ['staff', ...parts];

export const isManager = (u: AuthUser) => u.role === 'owner' || u.role === 'manager';

export function useStaffList(includeArchived = false) {
  return useQuery({ queryKey: staffKey('list', includeArchived), queryFn: () => get<StaffDto[]>('/staff', includeArchived ? { includeArchived: true } : undefined) });
}

/** The property's timezone (Asia/Colombo), so times show as the villa's wall clock. */
export function useTz() {
  return useSettings().data?.timezone ?? 'Asia/Colombo';
}

export const useLocalToday = () => localDate(useTz());

/** HH:mm of an ISO instant in the villa's timezone. */
export const hm = (iso: string | null | undefined, tz: string) => (iso ? localTime(tz, new Date(iso)) : '—');
/** Local date + HH:mm → ISO instant. */
export const toInstant = (date: string, time: string, tz: string) => zonedInstant(date, time, tz).toISOString();

/** Runs a mutation, refreshes staff (and housekeeping) data, and keeps the error for display. */
export function useStaffAction<T = unknown>(onDone?: (r: T) => void) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (fn: () => Promise<T>) => fn(),
    onSuccess: (r) => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['staff'] });
      void qc.invalidateQueries({ queryKey: ['pms'] });
      onDone?.(r);
    },
    onError: (e) => setError(errorText(e)),
  });
  const run = (fn: () => Promise<T>) => m.mutateAsync(fn).then(() => true, () => false);
  return { run, busy: m.isPending, error, setError };
}

/** Big on-screen digit keys for the time clock (a keyboard works too). */
export function PinPad({ value, onChange, onEnter, max = 6, disabled }: { value: string; onChange: Dispatch<SetStateAction<string>>; onEnter: () => void; max?: number; disabled?: boolean }) {
  const press = (k: string) => {
    if (disabled) return;
    if (k === '⌫') onChange((v) => v.slice(0, -1));
    else if (k === 'OK') onEnter();
    else onChange((v) => (v.length < max ? v + k : v));
  };
  return (
    <div className="pin-pad">
      <div className="pin-dots">
        {Array.from({ length: Math.max(4, value.length) }, (_, i) => (
          <span key={i} className={i < value.length ? 'on' : ''} />
        ))}
      </div>
      <div className="pin-keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map((k) => (
          <button key={k} type="button" className={`pin-key ${k === 'OK' ? 'ok' : ''}`} disabled={disabled || (k === 'OK' && value.length < 4)} onClick={() => press(k)}>
            {k}
          </button>
        ))}
      </div>
    </div>
  );
}

/** "Monday 4 Jan" style label for a YYYY-MM-DD. */
export const dayLabel = (date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });

/** Save text as a file (Electron shows the Save dialog). */
export function download(filename: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
