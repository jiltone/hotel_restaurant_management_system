-- Menu item photos.
ALTER TABLE "menu_items" ADD COLUMN "image_updated_at" TIMESTAMPTZ;

CREATE TABLE "menu_item_images" (
    "menu_item_id" UUID NOT NULL,
    "mime_type" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "menu_item_images_pkey" PRIMARY KEY ("menu_item_id"),
    CONSTRAINT "menu_item_images_mime_type_check" CHECK ("mime_type" IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT "menu_item_images_size_check" CHECK (octet_length("data") BETWEEN 1 AND 1048576)
);

ALTER TABLE "menu_item_images" ADD CONSTRAINT "menu_item_images_menu_item_id_fkey"
    FOREIGN KEY ("menu_item_id") REFERENCES "menu_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
