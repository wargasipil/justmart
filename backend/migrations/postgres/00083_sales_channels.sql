-- +goose Up
-- Saluran penjualan: ojol channels typed in by hand (card R9, decision 7:
-- GoFood / GrabFood / ShopeeFood + the shop's own, no platform API; mockups
-- resto_settings_1 "Saluran penjualan" + resto_menu_1 "Harga per saluran").
-- Restaurant only (the other packs never write these).
--
-- 1. Channels per WAREHOUSE (one warehouse = one outlet, decision 13): each
--    outlet has its own merchant account on a platform.
--      markup_bp       the channel's price = the Kasir price + this % (bp),
--                      rounded to round_to rupiah (half up); 0 = same price
--      commission_bp   the platform's cut of an order's total, plus
--      commission_fee  a fixed fee per order (whole rupiah)
--      account_id      the Keuangan account the platform pays into ("Dompet
--                      GoFood"): an order's money and its commission post there
--      enabled         offered at the Kasir (the switch in Pengaturan)
--    Deleting archives (active = false) so past sales keep their channel.
CREATE TABLE sales_channels (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id   UUID NOT NULL REFERENCES warehouses(id),
  name           TEXT NOT NULL,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  markup_bp      INTEGER NOT NULL DEFAULT 0,
  round_to       BIGINT NOT NULL DEFAULT 500,
  commission_bp  INTEGER NOT NULL DEFAULT 0,
  commission_fee BIGINT NOT NULL DEFAULT 0,
  account_id     UUID NULL REFERENCES financial_accounts(id),
  enabled        BOOLEAN NOT NULL DEFAULT TRUE,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sales_channels_numbers_check CHECK (markup_bp >= 0 AND commission_bp >= 0 AND commission_bp <= 10000 AND commission_fee >= 0 AND round_to >= 1)
);
CREATE UNIQUE INDEX sales_channels_name_key ON sales_channels(warehouse_id, lower(name)) WHERE active;

-- 2. A menu item's own price on a channel ("Harga per saluran" > Ubah harga),
--    per BASE unit; no row = the channel's markup over the Kasir price.
CREATE TABLE sales_channel_prices (
  channel_id UUID NOT NULL REFERENCES sales_channels(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price      BIGINT NOT NULL CHECK (price > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (channel_id, product_id)
);

-- 3. The sale side. A DRAFT ojol order carries its channel (its lines are
--    priced for it: sale_items.channel_priced); paying it freezes the
--    channel's name, the commission and the account the money went to, so a
--    later change to the channel never changes a sale.
ALTER TABLE sales ADD COLUMN channel_id UUID NULL REFERENCES sales_channels(id);
ALTER TABLE sales ADD COLUMN channel_name TEXT NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN channel_ref TEXT NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN channel_commission BIGINT NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN channel_account_id UUID NULL REFERENCES financial_accounts(id);
CREATE INDEX sales_channel_idx ON sales(channel_id) WHERE channel_id IS NOT NULL;
ALTER TABLE sale_items ADD COLUMN channel_priced BOOLEAN NOT NULL DEFAULT FALSE;

-- +goose Down
ALTER TABLE sale_items DROP COLUMN channel_priced;
DROP INDEX IF EXISTS sales_channel_idx;
ALTER TABLE sales DROP COLUMN channel_account_id;
ALTER TABLE sales DROP COLUMN channel_commission;
ALTER TABLE sales DROP COLUMN channel_ref;
ALTER TABLE sales DROP COLUMN channel_name;
ALTER TABLE sales DROP COLUMN channel_id;
DROP TABLE IF EXISTS sales_channel_prices;
DROP TABLE IF EXISTS sales_channels;
