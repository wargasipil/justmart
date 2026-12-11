-- +goose Up
-- Mirror of postgres 00068_stock_reports.sql (SQLite dialect). See that file for
-- what every table and column means. `day` is stored as 'YYYY-MM-DD' text.
CREATE TABLE stock_daily_reports (
    day          DATE    NOT NULL,
    warehouse_id TEXT    NOT NULL,
    batch_id     TEXT    NOT NULL,
    product_id   TEXT    NOT NULL,
    qty          INTEGER NOT NULL,
    PRIMARY KEY (warehouse_id, day, batch_id)
);
CREATE INDEX stock_daily_reports_product_idx ON stock_daily_reports (warehouse_id, product_id, day);

CREATE TABLE stock_ongoing_daily_reports (
    day          DATE    NOT NULL,
    warehouse_id TEXT    NOT NULL,
    product_id   TEXT    NOT NULL,
    qty          INTEGER NOT NULL,
    PRIMARY KEY (warehouse_id, day, product_id)
);

CREATE TABLE stock_ongoing_booked (
    purchase_order_id TEXT    NOT NULL,
    product_id        TEXT    NOT NULL,
    warehouse_id      TEXT    NOT NULL,
    qty               INTEGER NOT NULL,
    PRIMARY KEY (purchase_order_id, product_id)
);

-- +goose Down
DROP TABLE IF EXISTS stock_ongoing_booked;
DROP TABLE IF EXISTS stock_ongoing_daily_reports;
DROP TABLE IF EXISTS stock_daily_reports;
