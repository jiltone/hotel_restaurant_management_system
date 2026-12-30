-- Phase 2: reservations lifecycle timestamps, invoice numbers, idempotent night-audit charges.

-- AlterTable
ALTER TABLE "folio_charges" ADD COLUMN     "source_key" TEXT;

-- AlterTable
ALTER TABLE "folios" ADD COLUMN     "invoice_number" TEXT;

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "checked_in_at" TIMESTAMPTZ,
ADD COLUMN     "checked_out_at" TIMESTAMPTZ;

-- CreateIndex
CREATE UNIQUE INDEX "folio_charges_source_key_key" ON "folio_charges"("source_key");

-- CreateIndex
CREATE UNIQUE INDEX "folios_invoice_number_key" ON "folios"("invoice_number");

-- Payments must be non-zero; charges keep a sane quantity.
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_nonzero_check" CHECK ("amount" <> 0);
ALTER TABLE "folio_charges" ADD CONSTRAINT "folio_charges_quantity_check" CHECK ("quantity" > 0);
