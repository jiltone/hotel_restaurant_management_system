import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  can,
  formatQty,
  MOVEMENT_KIND_LABELS,
  PO_STATUS_LABELS,
  type AuthUser,
  type MovementKind,
  type PoStatus,
  type StockItemDto,
  type SupplierDto,
} from '@tev/shared';
import { errorText, get } from '../../api';

/** Every Phase 4 query key starts with 'inv' so one realtime event refreshes them all. */
export const invKey = (...parts: unknown[]) => ['inv', ...parts];

export const canEditStock = (u: AuthUser) => can(u.role, 'inventory', 'write');

export function useStockItems(includeArchived = false) {
  return useQuery({ queryKey: invKey('items', includeArchived), queryFn: () => get<StockItemDto[]>('/stock-items', includeArchived ? { includeArchived: true } : undefined) });
}

export function useSuppliers(includeArchived = false) {
  return useQuery({ queryKey: invKey('suppliers', includeArchived), queryFn: () => get<SupplierDto[]>('/suppliers', includeArchived ? { includeArchived: true } : undefined) });
}

/** A quantity with its unit: "1.5 kg". */
export function Qty({ value, unit, signed }: { value: string | number; unit?: string; signed?: boolean }) {
  const n = Number(value);
  return (
    <span className={`money ${n < 0 ? 'neg' : ''}`}>
      {signed && n > 0 ? '+' : ''}
      {formatQty(value)}
      {unit ? ` ${unit}` : ''}
    </span>
  );
}

export function MovementBadge({ kind }: { kind: MovementKind }) {
  return <span className={`badge mv-${kind}`}>{MOVEMENT_KIND_LABELS[kind]}</span>;
}

export function PoBadge({ status }: { status: PoStatus }) {
  return <span className={`badge po-${status}`}>{PO_STATUS_LABELS[status]}</span>;
}

/** Runs a mutation, refreshes inventory data, and keeps the error for display. */
export function useInvAction<T = unknown>(onDone?: (r: T) => void) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (fn: () => Promise<T>) => fn(),
    onSuccess: (r) => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ['inv'] });
      onDone?.(r);
    },
    onError: (e) => setError(errorText(e)),
  });
  /** Resolves true on success; errors are shown, not thrown. */
  const run = (fn: () => Promise<T>) => m.mutateAsync(fn).then(() => true, () => false);
  return { run, busy: m.isPending, error, setError };
}

/** Number input that keeps what was typed (so "0." and "" work) and reports a number. */
export function NumInput({ value, onChange, min = 0, step = 'any', className = 'num-input', placeholder, autoFocus }: {
  value: string;
  onChange: (v: string) => void;
  min?: number;
  step?: string;
  className?: string;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  return <input className={className} type="number" inputMode="decimal" min={min} step={step} value={value} placeholder={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />;
}

/** "30 Dec, 14:05" in local time. */
export const when = (isoTime: string) => new Date(isoTime).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** "" or a finite number ≥ 0. */
export const validNum = (v: string, { positive = false } = {}) => v.trim() !== '' && Number.isFinite(Number(v)) && (positive ? Number(v) > 0 : Number(v) >= 0);
