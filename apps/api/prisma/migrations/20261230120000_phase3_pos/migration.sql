-- Phase 3: restaurant POS (menu, tables, orders, KOTs, bills).

-- AlterTable
ALTER TABLE "bills" ADD COLUMN     "business_date" DATE NOT NULL,
ADD COLUMN     "closed_at" TIMESTAMPTZ,
ADD COLUMN     "void_reason" TEXT;

-- AlterTable
ALTER TABLE "menu_categories" ADD COLUMN     "archived_at" TIMESTAMPTZ;

-- CreateIndex
CREATE INDEX "bills_business_date_idx" ON "bills"("business_date");

-- CreateIndex
CREATE INDEX "orders_status_idx" ON "orders"("status");

-- Guard rails the API also enforces.
ALTER TABLE "bill_orders" ADD CONSTRAINT "bill_orders_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_check" CHECK ("price" >= 0);
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_seats_check" CHECK ("seats" > 0);
ALTER TABLE "bills" ADD CONSTRAINT "bills_amounts_check" CHECK ("subtotal" >= 0 AND "discount" >= 0 AND "discount" <= "subtotal" AND "total" >= 0);
