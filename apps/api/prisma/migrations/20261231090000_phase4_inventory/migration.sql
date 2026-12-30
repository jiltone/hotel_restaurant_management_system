-- Phase 4: inventory.

-- Order lines remember when their recipe stock was deducted (once, when the kitchen starts).
ALTER TABLE "order_items" ADD COLUMN "stock_deducted_at" TIMESTAMPTZ;

-- Purchase orders get a number and lifecycle fields. (No rows exist before Phase 4.)
ALTER TABLE "purchase_orders"
  ADD COLUMN "number" TEXT NOT NULL,
  ADD COLUMN "notes" TEXT,
  ADD COLUMN "ordered_at" TIMESTAMPTZ,
  ADD COLUMN "closed_at" TIMESTAMPTZ,
  ADD COLUMN "cancel_reason" TEXT,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "purchase_orders_number_key" ON "purchase_orders"("number");
CREATE INDEX "purchase_order_lines_purchase_order_id_idx" ON "purchase_order_lines"("purchase_order_id");

-- Stock counts.
CREATE TABLE "stock_counts" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "notes" TEXT,
    "tolerance_pct" DECIMAL(5,2) NOT NULL,
    "created_by" UUID,
    "change_no" BIGINT NOT NULL DEFAULT next_change_no(),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stock_counts_number_key" ON "stock_counts"("number");

CREATE TABLE "stock_count_lines" (
    "id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "stock_item_id" UUID NOT NULL,
    "expected" DECIMAL(12,3) NOT NULL,
    "counted" DECIMAL(12,3) NOT NULL,
    "unit_cost" DECIMAL(12,2),
    CONSTRAINT "stock_count_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_count_lines_counted_check" CHECK ("counted" >= 0)
);
CREATE UNIQUE INDEX "stock_count_lines_count_id_stock_item_id_key" ON "stock_count_lines"("count_id", "stock_item_id");
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_count_id_fkey"
    FOREIGN KEY ("count_id") REFERENCES "stock_counts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_stock_item_id_fkey"
    FOREIGN KEY ("stock_item_id") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER "stock_counts_bump_change_no" BEFORE UPDATE ON "stock_counts"
    FOR EACH ROW EXECUTE FUNCTION bump_change_no();

-- Movements can come from a count.
ALTER TABLE "stock_movements" ADD COLUMN "source_count_id" UUID;
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_source_count_id_fkey"
    FOREIGN KEY ("source_count_id") REFERENCES "stock_counts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "stock_movements_source_order_item_id_idx" ON "stock_movements"("source_order_item_id");
CREATE INDEX "stock_movements_source_po_id_idx" ON "stock_movements"("source_po_id");

-- Value checks.
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_category_check"
    CHECK ("category" IN ('kitchen','bar','housekeeping','maintenance'));
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_reorder_level_check" CHECK ("reorder_level" >= 0);
ALTER TABLE "stock_items" ADD CONSTRAINT "stock_items_avg_cost_check" CHECK ("avg_cost" IS NULL OR "avg_cost" >= 0);
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_delta_check" CHECK ("delta" <> 0);
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_amounts_check"
    CHECK ("quantity_ordered" > 0 AND "quantity_received" >= 0 AND "unit_cost" >= 0);

-- The stock ledger is append-only: mistakes are corrected with a new adjustment.
CREATE OR REPLACE FUNCTION stock_movements_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'stock_movements is append-only; record an adjustment instead';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "stock_movements_no_update" BEFORE UPDATE OR DELETE ON "stock_movements"
    FOR EACH ROW EXECUTE FUNCTION stock_movements_append_only();
