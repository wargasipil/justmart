-- +goose Up
-- Service charge, split payment and open orders (card R3). Same shape as
-- postgres/00077_restaurant_checkout.sql; read that file for the why of each part.
ALTER TABLE sales ADD COLUMN service_charge_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN service_charge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN sent_at DATETIME;
ALTER TABLE sales ADD COLUMN queue_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN order_name TEXT NOT NULL DEFAULT '';
CREATE INDEX sales_open_orders_idx ON sales(warehouse_id, sent_at) WHERE status = 'DRAFT' AND sent_at IS NOT NULL;

CREATE TABLE order_queue_counters (
    warehouse_id TEXT    NOT NULL,
    day          TEXT    NOT NULL,
    last_no      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (warehouse_id, day)
);

CREATE TABLE sale_tenders (
    id             TEXT PRIMARY KEY,
    sale_id        TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    method         TEXT NOT NULL,
    payment_source TEXT NOT NULL,
    amount         INTEGER NOT NULL,
    received       INTEGER NOT NULL DEFAULT 0,
    account_id     TEXT REFERENCES financial_accounts(id),
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX sale_tenders_sale_idx ON sale_tenders(sale_id);

ALTER TABLE sale_daily_reports ADD COLUMN service_charge INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE sale_daily_reports DROP COLUMN service_charge;
DROP TABLE IF EXISTS sale_tenders;
DROP TABLE IF EXISTS order_queue_counters;
DROP INDEX IF EXISTS sales_open_orders_idx;
ALTER TABLE sales DROP COLUMN order_name;
ALTER TABLE sales DROP COLUMN queue_no;
ALTER TABLE sales DROP COLUMN sent_at;
ALTER TABLE sales DROP COLUMN service_charge;
ALTER TABLE sales DROP COLUMN service_charge_bp;
