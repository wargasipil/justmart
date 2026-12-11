-- +goose Up
-- Mirror of postgres 00067_sale_reports.sql (SQLite dialect). See that file for
-- what every table and column means. `day` is stored as 'YYYY-MM-DD' text.
CREATE TABLE sale_daily_reports (
    day          DATE    NOT NULL,
    warehouse_id TEXT    NOT NULL,
    user_id      TEXT    NOT NULL,
    customer_id  TEXT    NOT NULL DEFAULT '',
    revenue      INTEGER NOT NULL DEFAULT 0,
    cogs         INTEGER NOT NULL DEFAULT 0,
    sales_count  INTEGER NOT NULL DEFAULT 0,
    service_fee  INTEGER NOT NULL DEFAULT 0,
    discount     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (warehouse_id, day, user_id, customer_id)
);

CREATE TABLE sale_item_daily_reports (
    day          DATE    NOT NULL,
    warehouse_id TEXT    NOT NULL,
    product_id   TEXT    NOT NULL,
    user_id      TEXT    NOT NULL,
    item_revenue INTEGER NOT NULL DEFAULT 0,
    cogs         INTEGER NOT NULL DEFAULT 0,
    qty_sold     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (warehouse_id, day, product_id, user_id)
);

CREATE TABLE analytic_report_builds (
    name     TEXT     PRIMARY KEY NOT NULL,
    version  INTEGER  NOT NULL,
    built_at DATETIME NOT NULL
);

-- +goose Down
DROP TABLE IF EXISTS analytic_report_builds;
DROP TABLE IF EXISTS sale_item_daily_reports;
DROP TABLE IF EXISTS sale_daily_reports;
