-- +goose Up
-- v2.1.1 (card BF2). Same changes as postgres/00087_bf2_buying_sessions.sql;
-- read that file for the why.
ALTER TABLE purchase_orders ADD COLUMN short_closed_at DATETIME NULL;
ALTER TABLE purchase_orders ADD COLUMN short_closed_by TEXT NULL;
ALTER TABLE purchase_orders ADD COLUMN short_close_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_order_items ADD COLUMN short_qty INTEGER NOT NULL DEFAULT 0;

DROP INDEX IF EXISTS price_agreements_active_key;
CREATE INDEX price_agreements_active_key_idx ON price_agreements(supplier_id, product_id, product_unit_id) WHERE active;

ALTER TABLE refresh_tokens ADD COLUMN revoke_reason TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE refresh_tokens DROP COLUMN revoke_reason;
DROP INDEX IF EXISTS price_agreements_active_key_idx;
CREATE UNIQUE INDEX price_agreements_active_key ON price_agreements(supplier_id, product_id, product_unit_id) WHERE active;
ALTER TABLE purchase_order_items DROP COLUMN short_qty;
ALTER TABLE purchase_orders DROP COLUMN short_close_reason;
ALTER TABLE purchase_orders DROP COLUMN short_closed_by;
ALTER TABLE purchase_orders DROP COLUMN short_closed_at;
