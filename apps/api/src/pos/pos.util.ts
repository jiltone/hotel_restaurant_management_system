import type { Prisma } from '@prisma/client';
import type {
  BillStatus,
  KotDto,
  KotStatus,
  MenuCategoryDto,
  MenuItemDto,
  OrderDto,
  OrderItemDto,
  OrderModifierSnapshot,
  OrderStatus,
  OrderSummaryDto,
  OrderType,
  TableDto,
} from '@tev/shared';
import type { PrismaService } from '../common/prisma.service';
import { D, fromDate, iso, money, type Dec, type Tx } from '../pms/pms.util';

/** Serialises order numbers, bill numbers and billing of order lines. */
export const POS_LOCK = 724_002;
export const lockPos = (tx: Tx) => tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${POS_LOCK}::bigint)`;

export const FLOOR = ['owner', 'manager', 'reception', 'waiter'] as const;
export const POS_ALL = ['owner', 'manager', 'reception', 'waiter', 'kitchen'] as const;

export const DEFAULT_STATION = 'kitchen';

export function toCategoryDto(c: Prisma.MenuCategoryGetPayload<object>): MenuCategoryDto {
  return { id: c.id, name: c.name, kitchenStation: c.kitchenStation ?? DEFAULT_STATION, sortOrder: c.sortOrder, archivedAt: iso(c.archivedAt) };
}

export function toMenuItemDto(i: Prisma.MenuItemGetPayload<{ include: { modifiers: true } }>): MenuItemDto {
  return {
    id: i.id,
    categoryId: i.categoryId,
    name: i.name,
    price: money(i.price),
    taxInclusive: i.taxInclusive,
    isAvailable: i.isAvailable,
    archivedAt: iso(i.archivedAt),
    imageVersion: iso(i.imageUpdatedAt),
    modifiers: [...i.modifiers]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((m) => ({ id: m.id, name: m.name, priceDelta: money(m.priceDelta) })),
  };
}

export function toTableDto(t: Prisma.DiningTableGetPayload<object>): TableDto {
  return { id: t.id, label: t.label, seats: t.seats, area: t.area, archivedAt: iso(t.archivedAt) };
}

/** Display names for user ids (staff full name, else username). */
export async function userNames(tx: Tx | PrismaService, ids: (string | null | undefined)[]) {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map<string, string>();
  const users = await tx.user.findMany({ where: { id: { in: unique } }, include: { staff: true } });
  return new Map(users.map((u) => [u.id, u.staff?.fullName ?? u.username]));
}

export const orderInclude = {
  table: true,
  reservation: { include: { primaryGuest: true, rooms: { include: { room: true, roomType: true } } } },
  items: {
    include: {
      kot: true,
      menuItem: { include: { category: true } },
      billLines: { include: { bill: { select: { id: true, number: true, status: true, total: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  },
  kots: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude;

export type OrderFull = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;
type OrderItemFull = OrderFull['items'][number];

export const modifiersOf = (json: Prisma.JsonValue): OrderModifierSnapshot[] => (Array.isArray(json) ? (json as unknown as OrderModifierSnapshot[]) : []);

export const lineAmount = (i: { unitPrice: Dec; quantity: number }) => i.unitPrice.mul(i.quantity);

export const billedQty = (i: Pick<OrderItemFull, 'billLines'>) =>
  i.billLines.filter((l) => l.bill.status !== 'void').reduce((s, l) => s + l.quantity, 0);

export function reservationRef(r: OrderFull['reservation']) {
  if (!r) return null;
  return {
    id: r.id,
    code: r.code,
    guestName: r.primaryGuest.fullName,
    rooms: r.rooms.map((rr) => (rr.room ? rr.room.number : rr.roomType.name)),
  };
}

function itemDto(i: OrderItemFull): OrderItemDto {
  return {
    id: i.id,
    menuItemId: i.menuItemId,
    name: i.nameSnapshot,
    unitPrice: money(i.unitPrice),
    quantity: i.quantity,
    amount: money(lineAmount(i)),
    modifiers: modifiersOf(i.modifiers),
    notes: i.notes,
    station: i.menuItem.category.kitchenStation ?? DEFAULT_STATION,
    kotId: i.kotId,
    kotStatus: (i.kot?.status as KotStatus | undefined) ?? null,
    voidedAt: iso(i.voidedAt),
    voidReason: i.voidReason,
    billedQuantity: billedQty(i),
    createdAt: i.createdAt.toISOString(),
  };
}

export function orderTotals(o: Pick<OrderFull, 'items'>) {
  let total = new D(0);
  let unbilled = new D(0);
  for (const i of o.items) {
    if (i.voidedAt) continue;
    total = total.add(lineAmount(i));
    unbilled = unbilled.add(i.unitPrice.mul(Math.max(0, i.quantity - billedQty(i))));
  }
  return { total, unbilled };
}

export function toOrderSummary(o: OrderFull, names: Map<string, string>): OrderSummaryDto {
  return {
    id: o.id,
    number: o.number,
    businessDate: fromDate(o.businessDate),
    type: o.type as OrderType,
    status: o.status as OrderStatus,
    table: o.table ? { id: o.table.id, label: o.table.label } : null,
    reservation: reservationRef(o.reservation),
    covers: o.covers,
    waiter: o.waiterId ? { id: o.waiterId, name: names.get(o.waiterId) ?? 'Unknown' } : null,
    total: money(orderTotals(o).total),
    createdAt: o.createdAt.toISOString(),
  };
}

export function toOrderDto(o: OrderFull, names: Map<string, string>): OrderDto {
  const bills = new Map<string, { id: string; number: string; status: BillStatus; total: string }>();
  for (const i of o.items)
    for (const l of i.billLines) bills.set(l.bill.id, { id: l.bill.id, number: l.bill.number, status: l.bill.status as BillStatus, total: money(l.bill.total) });
  return {
    ...toOrderSummary(o, names),
    notes: o.notes,
    items: o.items.map(itemDto),
    kots: o.kots.map((k) => ({ id: k.id, station: k.station, status: k.status as KotStatus, createdAt: k.createdAt.toISOString(), readyAt: iso(k.readyAt) })),
    bills: [...bills.values()].sort((a, b) => a.number.localeCompare(b.number)),
    unbilledTotal: money(orderTotals(o).unbilled),
  };
}

export const kotInclude = {
  items: { orderBy: { createdAt: 'asc' } },
  order: { include: { table: true, reservation: { include: { rooms: { include: { room: true } } } } } },
} satisfies Prisma.KotInclude;
export type KotFull = Prisma.KotGetPayload<{ include: typeof kotInclude }>;

export function toKotDto(k: KotFull, names: Map<string, string>): KotDto {
  const rooms = k.order.reservation?.rooms.map((r) => r.room?.number).filter(Boolean) ?? [];
  return {
    id: k.id,
    orderId: k.orderId,
    orderNumber: k.order.number,
    orderType: k.order.type as OrderType,
    tableLabel: k.order.table?.label ?? null,
    roomLabel: rooms.length ? `Room ${rooms.join(', ')}` : null,
    covers: k.order.covers,
    waiterName: k.order.waiterId ? (names.get(k.order.waiterId) ?? null) : null,
    orderNotes: k.order.notes,
    station: k.station,
    status: k.status as KotStatus,
    createdAt: k.createdAt.toISOString(),
    readyAt: iso(k.readyAt),
    printedAt: iso(k.printedAt),
    items: k.items.map((i) => ({
      id: i.id,
      name: i.nameSnapshot,
      quantity: i.quantity,
      modifiers: modifiersOf(i.modifiers).map((m) => m.name),
      notes: i.notes,
      voided: !!i.voidedAt,
    })),
  };
}
