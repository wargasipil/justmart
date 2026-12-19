-- +goose Up
-- Buka / Tutup kasir (card R4). Same shape as postgres/00078_cash_shifts.sql;
-- read that file for the why of each part. New tables plus nullable ADD
-- COLUMNs (SQLite allows a REFERENCES column added with a NULL default), so
-- no table rebuild.
CREATE TABLE cash_drawers (
    id           TEXT PRIMARY KEY NOT NULL,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    name         TEXT NOT NULL CHECK (name <> ''),
    active       BOOLEAN NOT NULL DEFAULT 1,
    created_at   DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at   DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX cash_drawers_name_uniq ON cash_drawers (warehouse_id, lower(name));

CREATE TABLE cash_shifts (
    id            TEXT PRIMARY KEY NOT NULL,
    warehouse_id  TEXT NOT NULL REFERENCES warehouses(id),
    drawer_id     TEXT NOT NULL REFERENCES cash_drawers(id),
    status        TEXT NOT NULL DEFAULT 'OPEN',
    opened_by     TEXT NOT NULL REFERENCES users(id),
    opened_at     DATETIME NOT NULL,
    opening_cash  INTEGER NOT NULL DEFAULT 0,
    closed_by     TEXT NULL REFERENCES users(id),
    closed_at     DATETIME NULL,
    expected_cash INTEGER NOT NULL DEFAULT 0,
    counted_cash  INTEGER NOT NULL DEFAULT 0,
    difference    INTEGER NOT NULL DEFAULT 0,
    coins         INTEGER NOT NULL DEFAULT 0,
    cash_count    TEXT NOT NULL DEFAULT '',
    close_note    TEXT NOT NULL DEFAULT '',
    created_at    DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX cash_shifts_one_open ON cash_shifts (drawer_id) WHERE status = 'OPEN';
CREATE INDEX cash_shifts_warehouse_idx ON cash_shifts (warehouse_id, opened_at);
CREATE INDEX cash_shifts_closed_idx ON cash_shifts (closed_at);

CREATE TABLE cash_shift_moves (
    id         TEXT PRIMARY KEY NOT NULL,
    shift_id   TEXT NOT NULL REFERENCES cash_shifts(id),
    direction  TEXT NOT NULL,
    amount     INTEGER NOT NULL CHECK (amount > 0),
    note       TEXT NOT NULL DEFAULT '',
    user_id    TEXT NOT NULL REFERENCES users(id),
    created_at DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX cash_shift_moves_shift_idx ON cash_shift_moves (shift_id);

ALTER TABLE sales ADD COLUMN shift_id TEXT NULL REFERENCES cash_shifts(id);
ALTER TABLE sales ADD COLUMN refund_shift_id TEXT NULL REFERENCES cash_shifts(id);
CREATE INDEX sales_shift_idx ON sales (shift_id) WHERE shift_id IS NOT NULL;
CREATE INDEX sales_refund_shift_idx ON sales (refund_shift_id) WHERE refund_shift_id IS NOT NULL;
ALTER TABLE sale_payments ADD COLUMN shift_id TEXT NULL REFERENCES cash_shifts(id);
CREATE INDEX sale_payments_shift_idx ON sale_payments (shift_id) WHERE shift_id IS NOT NULL;

ALTER TABLE financial_account_entries ADD COLUMN shift_id TEXT NULL REFERENCES cash_shifts(id);
ALTER TABLE financial_account_entries ADD COLUMN shift_move_id TEXT NULL REFERENCES cash_shift_moves(id);

INSERT INTO finance_categories (id, kind, name)
SELECT '00000000-0000-4000-8000-00000000fc07', 'EXPENSE', 'Kas keluar laci'
WHERE NOT EXISTS (SELECT 1 FROM finance_categories WHERE kind = 'EXPENSE' AND lower(name) = 'kas keluar laci');
INSERT INTO finance_categories (id, kind, name)
SELECT '00000000-0000-4000-8000-00000000fc12', 'INCOME', 'Kas masuk laci'
WHERE NOT EXISTS (SELECT 1 FROM finance_categories WHERE kind = 'INCOME' AND lower(name) = 'kas masuk laci');

-- +goose Down
ALTER TABLE financial_account_entries DROP COLUMN shift_move_id;
ALTER TABLE financial_account_entries DROP COLUMN shift_id;
DROP INDEX IF EXISTS sale_payments_shift_idx;
ALTER TABLE sale_payments DROP COLUMN shift_id;
DROP INDEX IF EXISTS sales_refund_shift_idx;
DROP INDEX IF EXISTS sales_shift_idx;
ALTER TABLE sales DROP COLUMN refund_shift_id;
ALTER TABLE sales DROP COLUMN shift_id;
DROP TABLE IF EXISTS cash_shift_moves;
DROP TABLE IF EXISTS cash_shifts;
DROP TABLE IF EXISTS cash_drawers;
DELETE FROM finance_categories WHERE id IN ('00000000-0000-4000-8000-00000000fc07', '00000000-0000-4000-8000-00000000fc12')
  AND NOT EXISTS (SELECT 1 FROM financial_account_entries e WHERE e.category_id = finance_categories.id);
