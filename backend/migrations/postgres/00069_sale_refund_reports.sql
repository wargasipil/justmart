-- +goose Up
-- Analytics revamp (CLAUDE.md "Analytics"): the daily report table the Refunds
-- metric (metrics/sales/refunds) reads. One row per cell: the refunded sales of
-- one LOCAL day (the day of the REFUND) x warehouse x cashier (the sale's) x
-- customer ('' = walk-in). Kept up to date by sale_report, the subscriber of
-- sale_completed / sale_refunded (internal/service/sale/report.go): each event
-- recomputes the cells its sale touches from the sales table, so a redelivered
-- or late event can never count twice. Built from history at boot (report
-- "sale_refund" in analytic_report_builds). `day` holds a plain local calendar
-- day; read it back through metric.BucketExpr, never as a timestamp.
CREATE TABLE sale_refund_daily_reports (
  day             DATE   NOT NULL,
  warehouse_id    UUID   NOT NULL,
  user_id         UUID   NOT NULL,
  customer_id     TEXT   NOT NULL DEFAULT '',
  refund_count    BIGINT NOT NULL DEFAULT 0,
  refund_amount   BIGINT NOT NULL DEFAULT 0,  -- sales.refund_amount: the sale's total at the refund, fee included
  restocked_count BIGINT NOT NULL DEFAULT 0,  -- refunds whose goods went back to stock (sales.refund_restocked)
  PRIMARY KEY (warehouse_id, day, user_id, customer_id)
);

-- +goose Down
DROP TABLE IF EXISTS sale_refund_daily_reports;
