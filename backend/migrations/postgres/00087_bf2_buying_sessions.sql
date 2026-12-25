-- +goose Up
-- v2.1.1 (card BF2): buying and sign-in fixes.
--
-- 1. Tutup PO: a partly received restock order the supplier will not finish
--    is closed with what came in. Each line keeps how much was cut
--    (short_qty, BASE units; ordered_qty drops by it), the order keeps when,
--    by whom and why. NULL short_closed_at = never closed short.
ALTER TABLE purchase_orders ADD COLUMN short_closed_at TIMESTAMPTZ NULL;
ALTER TABLE purchase_orders ADD COLUMN short_closed_by UUID NULL;
ALTER TABLE purchase_orders ADD COLUMN short_close_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_order_items ADD COLUMN short_qty INTEGER NOT NULL DEFAULT 0;

-- 2. Price agreements: several active agreements for one supplier, product
--    and unit may exist when their dates do not overlap (next year's price
--    entered early). The service refuses an overlap; the unique index that
--    allowed only one, whatever the dates, becomes a plain index.
DROP INDEX IF EXISTS price_agreements_active_key;
CREATE INDEX price_agreements_active_key_idx ON price_agreements(supplier_id, product_id, product_unit_id) WHERE active;

-- 3. Sign-out on a password change: why a refresh token was revoked, so a
--    device that was signed out reads "the password was changed" instead of
--    a stolen-token alarm. '' = rotated / signed out normally.
ALTER TABLE refresh_tokens ADD COLUMN revoke_reason TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE refresh_tokens DROP COLUMN revoke_reason;
DROP INDEX IF EXISTS price_agreements_active_key_idx;
CREATE UNIQUE INDEX price_agreements_active_key ON price_agreements(supplier_id, product_id, product_unit_id) WHERE active;
ALTER TABLE purchase_order_items DROP COLUMN short_qty;
ALTER TABLE purchase_orders DROP COLUMN short_close_reason;
ALTER TABLE purchase_orders DROP COLUMN short_closed_by;
ALTER TABLE purchase_orders DROP COLUMN short_closed_at;
