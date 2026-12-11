-- +goose Up
-- Analytics revamp (CLAUDE.md "Analytics revamp"): the daily report tables the
-- sale metrics read. One row per cell; a cell is the sum of its sales on one
-- LOCAL day: a completed sale counts on the day it was completed, and a refund
-- takes the whole sale back on the day it was refunded (owner 2026-12-08), so a
-- past day never changes. Kept up to date by sale_report, the subscriber of the
-- sale_completed / sale_refunded events (internal/service/sale/report.go): each
-- event recomputes the cells its sale touches from the sales tables, so a
-- redelivered or late event can never count twice. `day` holds a plain local
-- calendar day; read it back through metric.BucketExpr, never as a timestamp.

-- Sales: one cell per day x warehouse x cashier x customer ('' = walk-in).
CREATE TABLE sale_daily_reports (
  day          DATE   NOT NULL,
  warehouse_id UUID   NOT NULL,
  user_id      UUID   NOT NULL,
  customer_id  TEXT   NOT NULL DEFAULT '',
  revenue      BIGINT NOT NULL DEFAULT 0,  -- sales.total: line + cart discounts applied, service fee included
  cogs         BIGINT NOT NULL DEFAULT 0,  -- the units sold, each at its batch's cost price
  sales_count  BIGINT NOT NULL DEFAULT 0,
  service_fee  BIGINT NOT NULL DEFAULT 0,  -- sales.biaya_jasa
  discount     BIGINT NOT NULL DEFAULT 0,  -- cart discount + every line discount
  PRIMARY KEY (warehouse_id, day, user_id, customer_id)
);

-- Product sales: one cell per day x warehouse x product x cashier.
CREATE TABLE sale_item_daily_reports (
  day          DATE   NOT NULL,
  warehouse_id UUID   NOT NULL,
  product_id   UUID   NOT NULL,
  user_id      UUID   NOT NULL,
  item_revenue BIGINT NOT NULL DEFAULT 0,  -- sale_items.line_total: line discount applied, no cart discount, no fee
  cogs         BIGINT NOT NULL DEFAULT 0,
  qty_sold     BIGINT NOT NULL DEFAULT 0,  -- base units
  PRIMARY KEY (warehouse_id, day, product_id, user_id)
);

-- Which report tables have been built, at which version of their logic. On
-- boot a report whose row is missing or older is rebuilt from the operational
-- tables (history included) before the event bus starts.
CREATE TABLE analytic_report_builds (
  name     TEXT        PRIMARY KEY,
  version  INTEGER     NOT NULL,
  built_at TIMESTAMPTZ NOT NULL
);

-- +goose Down
DROP TABLE IF EXISTS analytic_report_builds;
DROP TABLE IF EXISTS sale_item_daily_reports;
DROP TABLE IF EXISTS sale_daily_reports;
