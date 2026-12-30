import { z } from 'zod';
import { isoDate, type PaymentDto } from './pms';

/** Restaurant POS: menu, tables, orders, kitchen tickets (KOTs) and bills (spec §3.4, Phase 3). */

const money = z.number().min(0).max(9_999_999_999.99);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();

/** Where a category's tickets go. Free text is allowed; these are the usual ones. */
export const KITCHEN_STATIONS = ['kitchen', 'bar'] as const;
export const STATION_LABELS: Record<string, string> = { kitchen: 'Kitchen', bar: 'Bar' };
export const stationLabel = (s: string) => STATION_LABELS[s] ?? s.charAt(0).toUpperCase() + s.slice(1);

export const ORDER_TYPES = ['dine_in', 'room_service', 'takeaway', 'staff_meal'] as const;
export type OrderType = (typeof ORDER_TYPES)[number];
export const ORDER_TYPE_LABELS: Record<OrderType, string> = {
  dine_in: 'Dine-in',
  room_service: 'Room service',
  takeaway: 'Takeaway',
  staff_meal: 'Staff meal',
};

export const ORDER_STATUSES = ['open', 'sent', 'served', 'billed', 'void'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
/** Orders still "on the floor" (table occupied). */
export const ACTIVE_ORDER_STATUSES: OrderStatus[] = ['open', 'sent', 'served'];

export const KOT_STATUSES = ['new', 'preparing', 'ready', 'served', 'cancelled'] as const;
export type KotStatus = (typeof KOT_STATUSES)[number];

export const BILL_STATUSES = ['open', 'paid', 'posted_to_room', 'void'] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];
export const BILL_STATUS_LABELS: Record<BillStatus, string> = {
  open: 'Unpaid',
  paid: 'Paid',
  posted_to_room: 'Posted to room',
  void: 'Void',
};

// ── Menu ──────────────────────────────────────────────────────────────────

export const createMenuCategorySchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  kitchenStation: z.string().trim().toLowerCase().min(1).max(30).default('kitchen'),
  sortOrder: z.number().int().min(0).max(10_000).default(0),
});
export type CreateMenuCategoryInput = z.infer<typeof createMenuCategorySchema>;
export const updateMenuCategorySchema = createMenuCategorySchema.omit({ id: true }).partial().extend({ archived: z.boolean().optional() });
export type UpdateMenuCategoryInput = z.infer<typeof updateMenuCategorySchema>;

export const modifierSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(100),
  /** Added to the item price; may be negative (e.g. "half portion"). */
  priceDelta: z.number().min(-9_999_999.99).max(9_999_999.99).default(0),
});
export type ModifierInput = z.infer<typeof modifierSchema>;

export const createMenuItemSchema = z.object({
  id: z.string().uuid().optional(),
  categoryId: z.string().uuid(),
  name: z.string().trim().min(1).max(150),
  price: money,
  taxInclusive: z.boolean().default(false),
  isAvailable: z.boolean().default(true),
  modifiers: z.array(modifierSchema).max(50).default([]),
});
export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;
export const updateMenuItemSchema = createMenuItemSchema
  .omit({ id: true, modifiers: true })
  .partial()
  .extend({ archived: z.boolean().optional() });
export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

export const replaceModifiersSchema = z.object({ modifiers: z.array(modifierSchema).max(50) });
export type ReplaceModifiersInput = z.infer<typeof replaceModifiersSchema>;

export const availabilitySchema = z.object({ isAvailable: z.boolean() });
export type AvailabilityInput = z.infer<typeof availabilitySchema>;

export const MENU_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Largest photo the API stores, in bytes. The desktop app shrinks photos well below this. */
export const MENU_IMAGE_MAX_BYTES = 1024 * 1024;
/** A photo as base64 (no `data:` prefix). */
export const menuImageSchema = z.object({
  mimeType: z.enum(MENU_IMAGE_TYPES),
  data: z
    .string()
    .max(Math.ceil(MENU_IMAGE_MAX_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Must be base64'),
});
export type MenuImageInput = z.infer<typeof menuImageSchema>;
export type MenuImageDto = MenuImageInput;

export interface MenuModifierDto {
  id: string;
  name: string;
  priceDelta: string;
}

export interface MenuCategoryDto {
  id: string;
  name: string;
  kitchenStation: string;
  sortOrder: number;
  archivedAt: string | null;
}

export interface MenuItemDto {
  id: string;
  categoryId: string;
  name: string;
  price: string;
  taxInclusive: boolean;
  isAvailable: boolean;
  archivedAt: string | null;
  /** Changes whenever the photo changes; null when the item has no photo. */
  imageVersion: string | null;
  modifiers: MenuModifierDto[];
}

export interface MenuDto {
  categories: MenuCategoryDto[];
  items: MenuItemDto[];
}

// ── Tables ────────────────────────────────────────────────────────────────

export const createTableSchema = z.object({
  id: z.string().uuid().optional(),
  label: z.string().trim().min(1).max(50),
  seats: z.number().int().min(1).max(100),
  area: optionalText(50),
});
export type CreateTableInput = z.infer<typeof createTableSchema>;
export const updateTableSchema = createTableSchema.omit({ id: true }).partial().extend({ archived: z.boolean().optional() });
export type UpdateTableInput = z.infer<typeof updateTableSchema>;

export interface TableDto {
  id: string;
  label: string;
  seats: number;
  area: string | null;
  archivedAt: string | null;
}

export interface TableStatusDto extends TableDto {
  orders: { id: string; number: number; status: OrderStatus; covers: number | null; total: string; openedAt: string; waiterName: string | null; readyKots: number }[];
  /** Sum of the active orders on this table. */
  total: string;
}

// ── Orders ────────────────────────────────────────────────────────────────

export const orderLineSchema = z.object({
  id: z.string().uuid().optional(),
  menuItemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(99).default(1),
  modifierIds: z.array(z.string().uuid()).max(20).default([]),
  notes: optionalText(200),
});
export type OrderLineInput = z.infer<typeof orderLineSchema>;

export const createOrderSchema = z
  .object({
    id: z.string().uuid().optional(),
    type: z.enum(ORDER_TYPES),
    tableId: z.string().uuid().nullable().optional(),
    reservationId: z.string().uuid().nullable().optional(),
    covers: z.number().int().min(1).max(200).nullable().optional(),
    notes: optionalText(500),
    items: z.array(orderLineSchema).max(100).default([]),
  })
  .refine((o) => o.type !== 'dine_in' || !!o.tableId, { message: 'Choose a table for a dine-in order', path: ['tableId'] })
  .refine((o) => o.type !== 'room_service' || !!o.reservationId, { message: 'Choose the guest for room service', path: ['reservationId'] });
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

export const updateOrderSchema = z.object({
  covers: z.number().int().min(1).max(200).nullable().optional(),
  notes: optionalText(500),
  reservationId: z.string().uuid().nullable().optional(),
});
export type UpdateOrderInput = z.infer<typeof updateOrderSchema>;

export const addOrderItemsSchema = z.object({ items: z.array(orderLineSchema).min(1).max(100) });
export type AddOrderItemsInput = z.infer<typeof addOrderItemsSchema>;

/** Unsent lines can be removed freely; lines already sent to the kitchen need a reason (manager). */
export const voidItemSchema = z.object({ reason: z.string().trim().max(500).optional() });
export type VoidItemInput = z.infer<typeof voidItemSchema>;

export const transferOrderSchema = z.object({ tableId: z.string().uuid() });
export type TransferOrderInput = z.infer<typeof transferOrderSchema>;

export const orderListSchema = z.object({
  /** 'active' = open/sent/served (default). */
  status: z.enum(['active', 'all', ...ORDER_STATUSES]).default('active'),
  date: isoDate.optional(),
  tableId: z.string().uuid().optional(),
});
export type OrderListQuery = z.infer<typeof orderListSchema>;

export interface OrderModifierSnapshot {
  id: string;
  name: string;
  priceDelta: string;
}

export interface OrderItemDto {
  id: string;
  menuItemId: string;
  name: string;
  /** Menu price plus modifiers, per unit. */
  unitPrice: string;
  quantity: number;
  amount: string;
  modifiers: OrderModifierSnapshot[];
  notes: string | null;
  station: string;
  kotId: string | null;
  kotStatus: KotStatus | null;
  voidedAt: string | null;
  voidReason: string | null;
  /** Quantity already on non-void bills. */
  billedQuantity: number;
  createdAt: string;
}

export interface OrderReservationRef {
  id: string;
  code: string;
  guestName: string;
  rooms: string[];
}

export interface OrderSummaryDto {
  id: string;
  number: number;
  businessDate: string;
  type: OrderType;
  status: OrderStatus;
  table: { id: string; label: string } | null;
  reservation: OrderReservationRef | null;
  covers: number | null;
  waiter: { id: string; name: string } | null;
  total: string;
  createdAt: string;
}

export interface OrderDto extends OrderSummaryDto {
  notes: string | null;
  items: OrderItemDto[];
  kots: { id: string; station: string; status: KotStatus; createdAt: string; readyAt: string | null }[];
  bills: { id: string; number: string; status: BillStatus; total: string }[];
  /** Sum of live lines not yet on a bill. */
  unbilledTotal: string;
}

/** Checked-in guests, for room service and "post to room". */
export interface InHouseGuestDto {
  reservationId: string;
  code: string;
  guestName: string;
  rooms: string[];
  departure: string;
}

// ── Kitchen tickets ───────────────────────────────────────────────────────

export const kotListSchema = z.object({
  station: z.string().trim().max(30).optional(),
  /** Comma separated; default new,preparing,ready. */
  status: z.string().max(100).optional(),
});
export type KotListQuery = z.infer<typeof kotListSchema>;

export const kotStatusSchema = z.object({ status: z.enum(['preparing', 'ready', 'served']) });
export type KotStatusInput = z.infer<typeof kotStatusSchema>;

export interface KotDto {
  id: string;
  orderId: string;
  orderNumber: number;
  orderType: OrderType;
  tableLabel: string | null;
  roomLabel: string | null;
  covers: number | null;
  waiterName: string | null;
  orderNotes: string | null;
  station: string;
  status: KotStatus;
  createdAt: string;
  readyAt: string | null;
  printedAt: string | null;
  items: { id: string; name: string; quantity: number; modifiers: string[]; notes: string | null; voided: boolean }[];
}

// ── Bills ─────────────────────────────────────────────────────────────────

const discountFields = {
  /** Amount in LKR off the subtotal (before service charge and taxes). */
  discount: z.number().min(0).max(9_999_999_999.99).default(0),
  discountReason: optionalText(300),
};

export const createBillSchema = z
  .object({
    id: z.string().uuid().optional(),
    /** Bill everything not yet billed on these orders (merge = several orders). */
    orderIds: z.array(z.string().uuid()).max(20).optional(),
    /** …or exactly these quantities (split). */
    lines: z.array(z.object({ orderItemId: z.string().uuid(), quantity: z.number().int().min(1).max(999) })).max(200).optional(),
    ...discountFields,
  })
  .refine((b) => (b.orderIds?.length ?? 0) > 0 || (b.lines?.length ?? 0) > 0, { message: 'Choose what to bill', path: ['orderIds'] })
  .refine((b) => !b.discount || !!b.discountReason?.trim(), { message: 'Give a reason for the discount', path: ['discountReason'] });
export type CreateBillInput = z.infer<typeof createBillSchema>;

export const updateBillSchema = z
  .object(discountFields)
  .refine((b) => !b.discount || !!b.discountReason?.trim(), { message: 'Give a reason for the discount', path: ['discountReason'] });
export type UpdateBillInput = z.infer<typeof updateBillSchema>;

export const postToRoomSchema = z.object({ reservationId: z.string().uuid() });
export type PostToRoomInput = z.infer<typeof postToRoomSchema>;

export const billListSchema = z.object({
  date: isoDate.optional(),
  status: z.enum(['all', ...BILL_STATUSES]).default('all'),
});
export type BillListQuery = z.infer<typeof billListSchema>;

export interface BillLineDto {
  orderItemId: string;
  orderId: string;
  orderNumber: number;
  name: string;
  modifiers: string[];
  quantity: number;
  unitPrice: string;
  amount: string;
}

export interface BillDto {
  id: string;
  number: string;
  businessDate: string;
  status: BillStatus;
  subtotal: string;
  discount: string;
  discountReason: string | null;
  serviceCharge: string;
  taxes: { sscl: string; vat: string };
  total: string;
  paid: string;
  due: string;
  lines: BillLineDto[];
  payments: PaymentDto[];
  orders: { id: string; number: number; type: OrderType; tableLabel: string | null }[];
  postedTo: { folioId: string; reservationId: string | null; code: string | null; guestName: string | null } | null;
  createdBy: string | null;
  createdAt: string;
  closedAt: string | null;
  voidReason: string | null;
}

export interface BillSummaryDto {
  id: string;
  number: string;
  businessDate: string;
  status: BillStatus;
  total: string;
  due: string;
  tables: string[];
  orderNumbers: number[];
  createdAt: string;
}

export interface ReceiptDto {
  propertyName: string;
  currency: string;
  rates: { serviceCharge: number; sscl: number; vat: number };
  bill: BillDto;
  /** 42-column plain text, ready for an ESC/POS printer. */
  text: string;
}
