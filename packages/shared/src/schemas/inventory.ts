import { z } from 'zod';
import { isoDate } from './pms';

/** Inventory: stock items, suppliers, recipes, movements, purchase orders, counts (spec §3.5, Phase 4). */

const cost = z.number().min(0).max(9_999_999_999.99);
/** Stock quantities have 3 decimals (e.g. 0.125 kg). */
const qty = z.number().min(0).max(999_999_999.999);
const positiveQty = z.number().gt(0).max(999_999_999.999);
const optionalText = (max: number) => z.string().trim().max(max).nullable().optional();
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

export const STOCK_CATEGORIES = ['kitchen', 'bar', 'housekeeping', 'maintenance'] as const;
export type StockCategory = (typeof STOCK_CATEGORIES)[number];
export const STOCK_CATEGORY_LABELS: Record<StockCategory, string> = {
  kitchen: 'Kitchen',
  bar: 'Bar',
  housekeeping: 'Housekeeping',
  maintenance: 'Maintenance',
};

/** Units are free text; these are offered first. Recipes use the item's own unit. */
export const STOCK_UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'pack', 'bottle', 'box'] as const;

export const MOVEMENT_KINDS = ['purchase', 'sale_consumption', 'adjustment', 'wastage', 'transfer', 'housekeeping_use'] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_KIND_LABELS: Record<MovementKind, string> = {
  purchase: 'Purchase',
  sale_consumption: 'Used in sales',
  adjustment: 'Adjustment',
  wastage: 'Wastage',
  transfer: 'Transfer',
  housekeeping_use: 'Housekeeping use',
};
/** Kinds staff can record by hand (sales use is automatic, transfers need locations). */
export const MANUAL_MOVEMENT_KINDS = ['purchase', 'wastage', 'housekeeping_use', 'adjustment'] as const;
export type ManualMovementKind = (typeof MANUAL_MOVEMENT_KINDS)[number];

export const PO_STATUSES = ['draft', 'ordered', 'partially_received', 'received', 'cancelled'] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  draft: 'Draft',
  ordered: 'Ordered',
  partially_received: 'Part received',
  received: 'Received',
  cancelled: 'Cancelled',
};

/** True when an item has a reorder level and is at or under it. */
export const isBelowReorder = (i: { quantityOnHand: string | number; reorderLevel: string | number }) =>
  Number(i.reorderLevel) > 0 && Number(i.quantityOnHand) <= Number(i.reorderLevel);

/** 1.500 → "1.5", 2.000 → "2". */
export const formatQty = (v: string | number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 3 }) : String(v);
};

// ── Suppliers ─────────────────────────────────────────────────────────────

export const createSupplierSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(150),
  phone: optionalText(50),
  address: optionalText(300),
  notes: optionalText(1000),
});
export type CreateSupplierInput = z.infer<typeof createSupplierSchema>;
export const updateSupplierSchema = createSupplierSchema.omit({ id: true }).partial().extend({ archived: z.boolean().optional() });
export type UpdateSupplierInput = z.infer<typeof updateSupplierSchema>;

export interface SupplierDto {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  archivedAt: string | null;
  itemCount: number;
}

// ── Stock items ───────────────────────────────────────────────────────────

export const createStockItemSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(150),
    category: z.enum(STOCK_CATEGORIES),
    unit: z.string().trim().toLowerCase().min(1).max(20),
    reorderLevel: qty.default(0),
    preferredSupplierId: z.string().uuid().nullable().optional(),
    /** Stock already on the shelf when the item is created. */
    openingQuantity: qty.default(0),
    openingUnitCost: cost.optional(),
  })
  .refine((v) => !v.openingQuantity || v.openingUnitCost !== undefined, {
    message: 'Give the unit cost of the opening stock',
    path: ['openingUnitCost'],
  });
export type CreateStockItemInput = z.infer<typeof createStockItemSchema>;

export const updateStockItemSchema = z.object({
  name: z.string().trim().min(1).max(150).optional(),
  category: z.enum(STOCK_CATEGORIES).optional(),
  unit: z.string().trim().toLowerCase().min(1).max(20).optional(),
  reorderLevel: qty.optional(),
  preferredSupplierId: z.string().uuid().nullable().optional(),
  archived: z.boolean().optional(),
});
export type UpdateStockItemInput = z.infer<typeof updateStockItemSchema>;

export const stockItemListSchema = z.object({
  belowReorder: flag.optional(),
  category: z.enum(STOCK_CATEGORIES).optional(),
  includeArchived: flag.optional(),
});
export type StockItemListQuery = z.infer<typeof stockItemListSchema>;

export interface StockItemDto {
  id: string;
  name: string;
  category: StockCategory;
  unit: string;
  reorderLevel: string;
  quantityOnHand: string;
  /** Weighted average cost per unit; null until stock with a cost is received. */
  avgCost: string | null;
  /** On hand × average cost (0 when negative or unknown). */
  value: string;
  belowReorder: boolean;
  preferredSupplierId: string | null;
  preferredSupplierName: string | null;
  archivedAt: string | null;
  /** Menu items whose recipe uses this item. */
  usedIn: number;
}

// ── Movements ─────────────────────────────────────────────────────────────

/**
 * A hand-recorded movement. `quantity` is always positive; the kind decides the sign,
 * except adjustments, which take `direction`.
 */
export const createMovementSchema = z
  .object({
    id: z.string().uuid().optional(),
    kind: z.enum(MANUAL_MOVEMENT_KINDS),
    quantity: positiveQty,
    direction: z.enum(['in', 'out']).optional(),
    unitCost: cost.optional(),
    reason: optionalText(300),
  })
  .refine((v) => v.kind !== 'purchase' || v.unitCost !== undefined, { message: 'Give the unit cost of the purchase', path: ['unitCost'] })
  .refine((v) => v.kind !== 'adjustment' || !!v.direction, { message: 'Say whether the adjustment adds or removes stock', path: ['direction'] })
  .refine((v) => !['adjustment', 'wastage'].includes(v.kind) || (v.reason?.trim().length ?? 0) >= 3, { message: 'Give a reason', path: ['reason'] });
export type CreateMovementInput = z.infer<typeof createMovementSchema>;

export const movementListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type MovementListQuery = z.infer<typeof movementListSchema>;

export interface StockMovementDto {
  id: string;
  stockItemId: string;
  kind: MovementKind;
  delta: string;
  unitCost: string | null;
  reason: string | null;
  /** Where it came from, for the history list: "Order #12", "PO-26-0003", "SC-26-0001". */
  source: string | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
}

export interface StockItemDetailDto extends StockItemDto {
  movements: StockMovementDto[];
  recipes: { menuItemId: string; menuItemName: string; quantity: string }[];
}

// ── Recipes ───────────────────────────────────────────────────────────────

export const replaceRecipeSchema = z.object({
  lines: z
    .array(z.object({ stockItemId: z.string().uuid(), quantity: positiveQty }))
    .max(40)
    .refine((ls) => new Set(ls.map((l) => l.stockItemId)).size === ls.length, 'Each stock item can appear once'),
});
export type ReplaceRecipeInput = z.infer<typeof replaceRecipeSchema>;

export interface RecipeLineDto {
  stockItemId: string;
  name: string;
  unit: string;
  quantity: string;
  /** quantity × average cost; null when the item has no cost yet. */
  cost: string | null;
}

export interface RecipeDto {
  menuItemId: string;
  menuItemName: string;
  categoryName: string;
  price: string;
  archived: boolean;
  lines: RecipeLineDto[];
  /** Sum of line costs (lines without a cost count as 0). */
  cost: string;
  /** cost ÷ price × 100, one decimal; null when the price is 0. */
  costPct: string | null;
  /** Some lines have no cost yet, so the total is a lower bound. */
  costIncomplete: boolean;
}

// ── Purchase orders ───────────────────────────────────────────────────────

const poLine = z.object({ stockItemId: z.string().uuid(), quantity: positiveQty, unitCost: cost });

export const createPurchaseOrderSchema = z.object({
  id: z.string().uuid().optional(),
  supplierId: z.string().uuid(),
  expectedOn: isoDate.nullable().optional(),
  notes: optionalText(1000),
  lines: z.array(poLine).min(1).max(100),
});
export type CreatePurchaseOrderInput = z.infer<typeof createPurchaseOrderSchema>;

/** Drafts only. `lines` replaces every line. */
export const updatePurchaseOrderSchema = createPurchaseOrderSchema.omit({ id: true }).partial();
export type UpdatePurchaseOrderInput = z.infer<typeof updatePurchaseOrderSchema>;

export const receivePurchaseOrderSchema = z.object({
  lines: z
    .array(
      z.object({
        lineId: z.string().uuid(),
        quantity: positiveQty,
        /** The price actually charged, if it differs from the order. */
        unitCost: cost.optional(),
      }),
    )
    .min(1)
    .max(100),
  note: optionalText(300),
});
export type ReceivePurchaseOrderInput = z.infer<typeof receivePurchaseOrderSchema>;

export const cancelPurchaseOrderSchema = z.object({ reason: optionalText(300) });
export type CancelPurchaseOrderInput = z.infer<typeof cancelPurchaseOrderSchema>;

export const purchaseOrderListSchema = z.object({
  /** 'open' = draft, ordered or part received (default). */
  status: z.enum(['open', 'all', ...PO_STATUSES]).default('open'),
  supplierId: z.string().uuid().optional(),
});
export type PurchaseOrderListQuery = z.infer<typeof purchaseOrderListSchema>;

export interface PurchaseOrderLineDto {
  id: string;
  stockItemId: string;
  name: string;
  unit: string;
  quantityOrdered: string;
  quantityReceived: string;
  unitCost: string;
  amount: string;
}

export interface PurchaseOrderSummaryDto {
  id: string;
  number: string;
  supplierId: string;
  supplierName: string;
  status: PoStatus;
  expectedOn: string | null;
  total: string;
  lineCount: number;
  createdAt: string;
  orderedAt: string | null;
}

export interface PurchaseOrderDto extends PurchaseOrderSummaryDto {
  notes: string | null;
  lines: PurchaseOrderLineDto[];
  createdByName: string | null;
  receipts: { at: string; byName: string | null; lines: { name: string; unit: string; quantity: string; unitCost: string | null }[] }[];
}

// ── Stock counts ──────────────────────────────────────────────────────────

export const createStockCountSchema = z.object({
  id: z.string().uuid().optional(),
  notes: optionalText(1000),
  lines: z
    .array(z.object({ stockItemId: z.string().uuid(), counted: qty }))
    .min(1)
    .max(2000)
    .refine((ls) => new Set(ls.map((l) => l.stockItemId)).size === ls.length, 'Each stock item can be counted once'),
});
export type CreateStockCountInput = z.infer<typeof createStockCountSchema>;

export interface StockCountLineDto {
  stockItemId: string;
  name: string;
  unit: string;
  category: StockCategory;
  expected: string;
  counted: string;
  variance: string;
  /** variance ÷ expected × 100, one decimal; null when expected is 0. */
  variancePct: string | null;
  /** variance × average cost at the time of the count. */
  varianceValue: string | null;
  /** Off by more than the tolerance in Settings. */
  flagged: boolean;
}

export interface StockCountSummaryDto {
  id: string;
  number: string;
  createdAt: string;
  createdByName: string | null;
  lineCount: number;
  flaggedCount: number;
  /** Lines whose count matched the system exactly. */
  matchedCount: number;
  varianceValue: string;
  tolerancePct: string;
}

export interface StockCountDto extends StockCountSummaryDto {
  notes: string | null;
  lines: StockCountLineDto[];
}
