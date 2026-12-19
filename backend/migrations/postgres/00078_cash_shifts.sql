-- +goose Up
-- Buka / Tutup kasir (card R4, core for every business type, decision 8).
--
-- 1. cash_drawers: the tills of a warehouse ("Laci 1"). A PC remembers which
--    drawer it is; the name is unique per warehouse (case-insensitive).
-- 2. cash_shifts: one drawer's shift, opened with the cash in it (modal awal)
--    and closed with a count. The partial unique index allows ONE open shift
--    per drawer. expected_cash / counted_cash / difference are frozen at
--    close; cash_count is the per-denomination count as JSON
--    ([{"denomination":100000,"count":9}, ...]) plus coins as one amount.
-- 3. cash_shift_moves: kas masuk / keluar during the shift (not a sale).
-- 4. sales.shift_id (the shift whose drawer took the money),
--    sales.refund_shift_id (the drawer that paid a refund back) and
--    sale_payments.shift_id (a credit payment taken at a drawer), so a
--    shift's expected cash is counted from its own records.
-- 5. financial_account_entries.shift_id / shift_move_id link the Keuangan
--    entries the shift posts (kas masuk / keluar = INCOME / EXPENSE in the
--    two seeded categories below; the difference = ADJUSTMENT "Selisih kas"),
--    and make each posting idempotent.
CREATE TABLE cash_drawers (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  name         TEXT NOT NULL CHECK (name <> ''),
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cash_drawers_name_uniq ON cash_drawers (warehouse_id, lower(name));

CREATE TABLE cash_shifts (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id  UUID NOT NULL REFERENCES warehouses(id),
  drawer_id     UUID NOT NULL REFERENCES cash_drawers(id),
  status        TEXT NOT NULL DEFAULT 'OPEN',   -- OPEN | CLOSED (validated by the service)
  opened_by     UUID NOT NULL REFERENCES users(id),
  opened_at     TIMESTAMPTZ NOT NULL,
  opening_cash  BIGINT NOT NULL DEFAULT 0,
  closed_by     UUID NULL REFERENCES users(id),
  closed_at     TIMESTAMPTZ NULL,
  expected_cash BIGINT NOT NULL DEFAULT 0,
  counted_cash  BIGINT NOT NULL DEFAULT 0,
  difference    BIGINT NOT NULL DEFAULT 0,
  coins         BIGINT NOT NULL DEFAULT 0,
  cash_count    TEXT NOT NULL DEFAULT '',
  close_note    TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cash_shifts_one_open ON cash_shifts (drawer_id) WHERE status = 'OPEN';
CREATE INDEX cash_shifts_warehouse_idx ON cash_shifts (warehouse_id, opened_at);
CREATE INDEX cash_shifts_closed_idx ON cash_shifts (closed_at);

CREATE TABLE cash_shift_moves (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_id   UUID NOT NULL REFERENCES cash_shifts(id),
  direction  TEXT NOT NULL,                    -- IN | OUT (validated by the service)
  amount     BIGINT NOT NULL CHECK (amount > 0),
  note       TEXT NOT NULL DEFAULT '',
  user_id    UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cash_shift_moves_shift_idx ON cash_shift_moves (shift_id);

ALTER TABLE sales ADD COLUMN shift_id UUID NULL REFERENCES cash_shifts(id);
ALTER TABLE sales ADD COLUMN refund_shift_id UUID NULL REFERENCES cash_shifts(id);
CREATE INDEX sales_shift_idx ON sales (shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX sales_refund_shift_idx ON sales (refund_shift_id) WHERE refund_shift_id IS NOT NULL;
ALTER TABLE sale_payments ADD COLUMN shift_id UUID NULL REFERENCES cash_shifts(id);
CREATE INDEX sale_payments_shift_idx ON sale_payments (shift_id) WHERE shift_id IS NOT NULL;

ALTER TABLE financial_account_entries ADD COLUMN shift_id UUID NULL REFERENCES cash_shifts(id);
ALTER TABLE financial_account_entries ADD COLUMN shift_move_id UUID NULL REFERENCES cash_shift_moves(id);

-- The two categories kas masuk / keluar post into. Skipped when the shop
-- already has a category of that name (the service then finds it by name).
INSERT INTO finance_categories (id, kind, name)
SELECT '00000000-0000-4000-8000-00000000fc07', 'EXPENSE', 'Kas keluar laci'
WHERE NOT EXISTS (SELECT 1 FROM finance_categories WHERE kind = 'EXPENSE' AND lower(name) = 'kas keluar laci');
INSERT INTO finance_categories (id, kind, name)
SELECT '00000000-0000-4000-8000-00000000fc12', 'INCOME', 'Kas masuk laci'
WHERE NOT EXISTS (SELECT 1 FROM finance_categories WHERE kind = 'INCOME' AND lower(name) = 'kas masuk laci');

-- +goose Down
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS shift_move_id;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS shift_id;
DROP INDEX IF EXISTS sale_payments_shift_idx;
ALTER TABLE sale_payments DROP COLUMN IF EXISTS shift_id;
DROP INDEX IF EXISTS sales_refund_shift_idx;
DROP INDEX IF EXISTS sales_shift_idx;
ALTER TABLE sales DROP COLUMN IF EXISTS refund_shift_id;
ALTER TABLE sales DROP COLUMN IF EXISTS shift_id;
DROP TABLE IF EXISTS cash_shift_moves;
DROP TABLE IF EXISTS cash_shifts;
DROP TABLE IF EXISTS cash_drawers;
DELETE FROM finance_categories WHERE id IN ('00000000-0000-4000-8000-00000000fc07', '00000000-0000-4000-8000-00000000fc12')
  AND NOT EXISTS (SELECT 1 FROM financial_account_entries e WHERE e.category_id = finance_categories.id);
