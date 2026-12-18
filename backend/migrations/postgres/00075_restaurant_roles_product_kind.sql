-- +goose Up
-- Restaurant pack, card R1.
--
-- 1. Two restaurant roles in users.role:
--      WAITER  = Pelayan: takes orders and serves tables, never takes money.
--      KITCHEN = Dapur: the kitchen screen only.
--    The business pack decides who may be assigned them (only a restaurant);
--    the CHECK only lists every role a row may hold.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('OWNER','PHARMACIST','CASHIER','APOTEKER','WAITER','KITCHEN'));

-- 2. What a product is for:
--      ITEM       = sold at the till (a retail product, a medicine, a
--                   restaurant's menu item). Every existing row.
--      INGREDIENT = bahan baku: stocked, bought and counted, never sold at the
--                   till (AddItem refuses it, the till never lists it).
--    No CHECK on purpose (like financial_account_entries.kind): later cards may
--    add kinds, and the service validates every write on both engines.
ALTER TABLE products ADD COLUMN product_kind TEXT NOT NULL DEFAULT 'ITEM';
CREATE INDEX products_product_kind_idx ON products(product_kind);

-- +goose Down
DROP INDEX IF EXISTS products_product_kind_idx;
ALTER TABLE products DROP COLUMN IF EXISTS product_kind;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('OWNER','PHARMACIST','CASHIER','APOTEKER'));
