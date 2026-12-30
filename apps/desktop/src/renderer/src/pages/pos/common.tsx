import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  BILL_STATUS_LABELS,
  formatDate,
  stationLabel,
  type BillStatus,
  type InHouseGuestDto,
  type KotDto,
  type KotStatus,
  type MenuDto,
  type MenuImageDto,
  type MenuItemDto,
  type OrderStatus,
  type ReceiptDto,
} from '@tev/shared';
import { get, send } from '../../api';

/** Every Phase 3 query key starts with 'pos' so one realtime event refreshes them all. */
export const posKey = (...parts: unknown[]) => ['pos', ...parts];

export function useMenu(includeArchived = false) {
  return useQuery({ queryKey: posKey('menu', includeArchived), queryFn: () => get<MenuDto>('/menu', includeArchived ? { includeArchived: true } : undefined) });
}

/**
 * A menu item's photo. Cached per photo version, outside the 'pos' keys, so menu
 * refreshes (sold out, price changes) don't download the pictures again.
 */
export function MenuPhoto({ item, className }: { item: Pick<MenuItemDto, 'id' | 'imageVersion' | 'name'>; className?: string }) {
  const img = useQuery({
    queryKey: ['menu-image', item.id, item.imageVersion],
    queryFn: () => get<MenuImageDto>(`/menu/items/${item.id}/image`),
    enabled: !!item.imageVersion,
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: 1,
  });
  if (!item.imageVersion || !img.data) return <div className={`menu-photo empty ${className ?? ''}`} aria-hidden />;
  return <img className={`menu-photo ${className ?? ''}`} src={`data:${img.data.mimeType};base64,${img.data.data}`} alt={item.name} draggable={false} />;
}

export function useInHouse() {
  return useQuery({ queryKey: ['pms', 'in-house'], queryFn: () => get<InHouseGuestDto[]>('/pos/in-house') });
}

/** Re-renders every `ms` so "minutes ago" labels stay current. */
export function useTick(ms = 30_000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export const minutesSince = (isoTime: string) => Math.max(0, Math.floor((Date.now() - Date.parse(isoTime)) / 60_000));

export function ago(isoTime: string) {
  const m = minutesSince(isoTime);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const clock = (isoTime: string) => new Date(isoTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

const ORDER_STATUS_LABEL: Record<OrderStatus, string> = { open: 'Not sent', sent: 'In kitchen', served: 'Served', billed: 'Billed', void: 'Void' };
export const OrderBadge = ({ status }: { status: OrderStatus }) => <span className={`badge order-${status}`}>{ORDER_STATUS_LABEL[status]}</span>;

const KOT_LABEL: Record<KotStatus, string> = { new: 'New', preparing: 'Preparing', ready: 'Ready', served: 'Served', cancelled: 'Cancelled' };
export const KotBadge = ({ status }: { status: KotStatus | null }) =>
  status ? <span className={`badge kot-${status}`}>{KOT_LABEL[status]}</span> : <span className="badge kot-unsent">Not sent</span>;

export const BillBadge = ({ status }: { status: BillStatus }) => <span className={`badge bill-${status}`}>{BILL_STATUS_LABELS[status]}</span>;

// ── Printing ──────────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function page(body: string, widthMm: number, fontPt: number) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { size: ${widthMm}mm auto; margin: 0; }
    body { margin: 0; padding: 3mm 3mm 8mm; width: ${widthMm - 6}mm; font-family: 'Consolas', 'Courier New', monospace; font-size: ${fontPt}pt; color: #000; }
    pre { margin: 0; font: inherit; white-space: pre-wrap; }
    .big { font-size: ${fontPt + 5}pt; font-weight: bold; }
    .line { display: flex; gap: 2mm; margin: 1.5mm 0; }
    .qty { font-weight: bold; min-width: 8mm; }
    .mods, .note { margin-left: 10mm; }
    .note { font-style: italic; }
    .void { text-decoration: line-through; }
    hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
  </style></head><body>${body}</body></html>`;
}

export function kotHtml(k: KotDto, widthMm = 80) {
  const where = k.tableLabel ? `Table ${k.tableLabel}` : (k.roomLabel ?? k.orderType.replace('_', ' '));
  const lines = k.items
    .map(
      (i) => `<div class="${i.voided ? 'void' : ''}"><div class="line big"><span class="qty">${i.quantity}×</span><span>${esc(i.name)}</span></div>
        ${i.modifiers.length ? `<div class="mods">+ ${i.modifiers.map(esc).join(', ')}</div>` : ''}
        ${i.notes ? `<div class="note">"${esc(i.notes)}"</div>` : ''}</div>`,
    )
    .join('');
  return page(
    `<div class="big">${esc(stationLabel(k.station).toUpperCase())} · #${k.orderNumber}</div>
     <div class="big">${esc(where)}${k.covers ? ` · ${k.covers} pax` : ''}</div>
     <div>${formatDate(k.createdAt.slice(0, 10))} ${clock(k.createdAt)}${k.waiterName ? ` · ${esc(k.waiterName)}` : ''}${k.printedAt ? ' · REPRINT' : ''}</div>
     <hr>${lines}<hr>
     ${k.orderNotes ? `<div class="note">${esc(k.orderNotes)}</div>` : ''}`,
    widthMm,
    11,
  );
}

export const receiptHtml = (r: ReceiptDto, widthMm = 80) => page(`<pre>${esc(r.text)}</pre>`, widthMm, widthMm >= 80 ? 9.5 : 7.5);

export async function printReceipt(billId: string) {
  const [r, cfg] = await Promise.all([get<ReceiptDto>(`/bills/${billId}/receipt`), window.tev.print.getConfig()]);
  const res = await window.tev.print.html(receiptHtml(r, cfg.paperWidthMm), 'receipt');
  if (!res.ok && res.error !== 'Printing was cancelled' && res.error !== 'cancelled') throw new Error(res.error ?? 'Printing failed');
}

/** Prints a kitchen ticket ("REPRINT" if it was printed before) and records the print on the server. */
export async function printKot(k: KotDto) {
  const cfg = await window.tev.print.getConfig();
  const res = await window.tev.print.html(kotHtml(k, cfg.paperWidthMm), 'kot');
  if (res.ok) await send<KotDto>('POST', `/kots/${k.id}/reprint`);
  else if (res.error !== 'Printing was cancelled' && res.error !== 'cancelled') throw new Error(res.error ?? 'Printing failed');
}
