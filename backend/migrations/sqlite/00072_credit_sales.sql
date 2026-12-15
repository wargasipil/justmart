-- +goose Up
-- Mirror of postgres 00072_credit_sales.sql (SQLite dialect). See that file
-- for what every table and column means. Plain defaulted ADD COLUMNs and a
-- new table, so no table rebuild.
ALTER TABLE sales ADD COLUMN is_credit      BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN due_date       TEXT    NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN down_payment   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN settled_amount INTEGER NOT NULL DEFAULT 0;

UPDATE sales SET settled_amount = total WHERE status IN ('COMPLETED', 'REFUNDED');

CREATE INDEX sales_credit_idx ON sales (customer_id, due_date) WHERE is_credit;

CREATE TABLE sale_payments (
    id             TEXT PRIMARY KEY NOT NULL,
    sale_id        TEXT NOT NULL REFERENCES sales(id),
    amount         INTEGER NOT NULL CHECK (amount > 0),
    account_id     TEXT NULL REFERENCES financial_accounts(id),
    payment_source TEXT NOT NULL DEFAULT '',
    paid_at        DATETIME NOT NULL,
    note           TEXT NOT NULL DEFAULT '',
    user_id        TEXT NOT NULL REFERENCES users(id),
    created_at     DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX sale_payments_sale_idx ON sale_payments (sale_id, paid_at);

ALTER TABLE financial_account_entries ADD COLUMN sale_payment_id TEXT NULL REFERENCES sale_payments(id);
CREATE INDEX financial_account_entries_sale_payment_idx ON financial_account_entries (sale_payment_id)
    WHERE sale_payment_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS financial_account_entries_sale_payment_idx;
ALTER TABLE financial_account_entries DROP COLUMN sale_payment_id;
DROP TABLE IF EXISTS sale_payments;
DROP INDEX IF EXISTS sales_credit_idx;
ALTER TABLE sales DROP COLUMN settled_amount;
ALTER TABLE sales DROP COLUMN down_payment;
ALTER TABLE sales DROP COLUMN due_date;
ALTER TABLE sales DROP COLUMN is_credit;
