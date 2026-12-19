-- +goose Up
-- Kasir resto (card R5). Same shape as postgres/00080_kasir_resto.sql; read
-- that file for the why of each part.
ALTER TABLE sales ADD COLUMN order_type TEXT NOT NULL DEFAULT '';
ALTER TABLE sale_items ADD COLUMN fired_qty INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE sale_items DROP COLUMN fired_qty;
ALTER TABLE sales DROP COLUMN order_type;
