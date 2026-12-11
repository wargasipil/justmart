-- +goose Up
-- Mirror of postgres 00069_sale_refund_reports.sql (SQLite dialect). See that
-- file for what the table and its columns mean. `day` is stored as 'YYYY-MM-DD'
-- text.
CREATE TABLE sale_refund_daily_reports (
    day             DATE    NOT NULL,
    warehouse_id    TEXT    NOT NULL,
    user_id         TEXT    NOT NULL,
    customer_id     TEXT    NOT NULL DEFAULT '',
    refund_count    INTEGER NOT NULL DEFAULT 0,
    refund_amount   INTEGER NOT NULL DEFAULT 0,
    restocked_count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (warehouse_id, day, user_id, customer_id)
);

-- +goose Down
DROP TABLE IF EXISTS sale_refund_daily_reports;
