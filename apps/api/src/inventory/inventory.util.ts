import type { Prisma } from '@prisma/client';
import {
  isBelowReorder,
  type MovementKind,
  type StockCategory,
  type StockItemDto,
  type StockMovementDto,
  type SupplierDto,
} from '@tev/shared';
import { D, iso, money, type Dec, type Tx } from '../pms/pms.util';

/** Advisory lock for PO and stock count numbers. (724001 bookings, 724002 POS.) */
export const INV_LOCK = 724_003;
export const lockInventory = (tx: Tx) => tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${INV_LOCK}::bigint)`;

/** Who hears about stock changes and low-stock alerts. */
export const STOCK_AUDIENCE = ['owner', 'manager', 'kitchen', 'inventory'] as const;
export const LOW_STOCK_AUDIENCE = ['owner', 'manager', 'inventory'] as const;

/** Quantities are stored with 3 decimals. */
export const qty = (d: Dec) => d.toFixed(3);
export const round3 = (d: Dec) => d.toDecimalPlaces(3, D.ROUND_HALF_UP);

export const stockItemInclude = {
  preferredSupplier: { select: { name: true } },
  _count: { select: { recipeLines: true } },
} satisfies Prisma.StockItemInclude;
export type StockItemFull = Prisma.StockItemGetPayload<{ include: typeof stockItemInclude }>;

export function toStockItemDto(i: StockItemFull): StockItemDto {
  const value = i.avgCost && i.quantityOnHand.gt(0) ? i.quantityOnHand.mul(i.avgCost) : new D(0);
  const dto = {
    id: i.id,
    name: i.name,
    category: i.category as StockCategory,
    unit: i.unit,
    reorderLevel: qty(i.reorderLevel),
    quantityOnHand: qty(i.quantityOnHand),
    avgCost: i.avgCost ? money(i.avgCost) : null,
    value: money(value),
    preferredSupplierId: i.preferredSupplierId,
    preferredSupplierName: i.preferredSupplier?.name ?? null,
    archivedAt: iso(i.archivedAt),
    usedIn: i._count.recipeLines,
  };
  return { ...dto, belowReorder: !i.archivedAt && isBelowReorder(dto) };
}

export function toSupplierDto(s: Prisma.SupplierGetPayload<{ include: { _count: { select: { stockItems: true } } } }>): SupplierDto {
  return {
    id: s.id,
    name: s.name,
    phone: s.phone,
    address: s.address,
    notes: s.notes,
    archivedAt: iso(s.archivedAt),
    itemCount: s._count.stockItems,
  };
}

export const movementInclude = {
  sourceOrderItem: { select: { order: { select: { number: true } } } },
  sourcePo: { select: { number: true } },
  sourceCount: { select: { number: true } },
} satisfies Prisma.StockMovementInclude;
export type MovementFull = Prisma.StockMovementGetPayload<{ include: typeof movementInclude }>;

export function toMovementDto(m: MovementFull, names: Map<string, string>): StockMovementDto {
  const source = m.sourcePo?.number ?? m.sourceCount?.number ?? (m.sourceOrderItem ? `Order #${m.sourceOrderItem.order.number}` : null);
  return {
    id: m.id,
    stockItemId: m.stockItemId,
    kind: m.kind as MovementKind,
    delta: qty(m.delta),
    unitCost: m.unitCost ? money(m.unitCost) : null,
    reason: m.reason,
    source,
    createdBy: m.createdBy,
    createdByName: m.createdBy ? (names.get(m.createdBy) ?? null) : null,
    createdAt: m.createdAt.toISOString(),
  };
}

/** Next "PREFIX-YY-NNNN" number. Call while holding the inventory lock. */
export async function nextInvNumber(tx: Tx, kind: 'po' | 'count', year: string) {
  const prefix = `${kind === 'po' ? 'PO' : 'SC'}-${year}-`;
  const last =
    kind === 'po'
      ? (await tx.purchaseOrder.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } }))?.number
      : (await tx.stockCount.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } }))?.number;
  return `${prefix}${String(last ? Number(last.slice(prefix.length)) + 1 : 1).padStart(4, '0')}`;
}
