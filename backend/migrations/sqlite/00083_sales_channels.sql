-- +goose Up
-- Saluran penjualan (card R9). Same shape as postgres/00083_sales_channels.sql;
-- read that file for the why of each part.
CREATE TABLE sales_channels (
    id             TEXT PRIMARY KEY NOT NULL,
    warehouse_id   TEXT NOT NULL REFERENCES warehouses(id),
    name           TEXT NOT NULL,
    sort_order     INTEGER NOT NULL DEFAULT 0,
    markup_bp      INTEGER NOT NULL DEFAULT 0,
    round_to       INTEGER NOT NULL DEFAULT 500,
    commission_bp  INTEGER NOT NULL DEFAULT 0,
    commission_fee INTEGER NOT NULL DEFAULT 0,
    account_id     TEXT NULL REFERENCES financial_accounts(id),
    enabled        BOOLEAN NOT NULL DEFAULT 1,
    active         BOOLEAN NOT NULL DEFAULT 1,
    created_at     DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at     DATETIME NOT NULL DEFAULT (datetime('now')),
    CONSTRAINT sales_channels_numbers_check CHECK (markup_bp >= 0 AND commission_bp >= 0 AND commission_bp <= 10000 AND commission_fee >= 0 AND round_to >= 1)
);
CREATE UNIQUE INDEX sales_channels_name_key ON sales_channels (warehouse_id, lower(name)) WHERE active;

CREATE TABLE sales_channel_prices (
    channel_id TEXT NOT NULL REFERENCES sales_channels(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    price      INTEGER NOT NULL CHECK (price > 0),
    updated_at DATETIME NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (channel_id, product_id)
);

ALTER TABLE sales ADD COLUMN channel_id TEXT NULL REFERENCES sales_channels(id);
ALTER TABLE sales ADD COLUMN channel_name TEXT NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN channel_ref TEXT NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN channel_commission INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN channel_account_id TEXT NULL REFERENCES financial_accounts(id);
CREATE INDEX sales_channel_idx ON sales (channel_id) WHERE channel_id IS NOT NULL;
ALTER TABLE sale_items ADD COLUMN channel_priced BOOLEAN NOT NULL DEFAULT 0;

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
