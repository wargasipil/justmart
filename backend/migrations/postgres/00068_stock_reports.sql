-- +goose Up
-- Analytics revamp (CLAUDE.md "Analytics revamp"): the report tables the stock
-- metric (Ready stock) reads. Kept by stock_report, the subscriber of the
-- stock_moved and purchase_order_changed events (internal/service/stock/report.go).
-- `day` holds a plain local calendar day; read it through metric.BucketExpr.

-- The stock ledger summed per cell: one LOCAL day x warehouse x lot. A lot's
-- product, cost price and expiry are read from batches when the report is read,
-- so a corrected cost or expiry date reaches every day at once. Each stock_moved
-- event recomputes its cell from stock_movements (a redelivery lands the same).
-- Units on hand at the close of day D = SUM(qty) over the days <= D.
CREATE TABLE stock_daily_reports (
  day          DATE   NOT NULL,
  warehouse_id UUID   NOT NULL,
  batch_id     UUID   NOT NULL,
  product_id   UUID   NOT NULL,
  qty          BIGINT NOT NULL,  -- base units, signed
  PRIMARY KEY (warehouse_id, day, batch_id)
);
CREATE INDEX stock_daily_reports_product_idx ON stock_daily_reports (warehouse_id, product_id, day);

-- Units still to arrive on open purchase orders, as changes per LOCAL day x
-- warehouse x product: on order at the close of day D = SUM(qty) over the days
-- <= D. Each purchase_order_changed event books the difference between what the
-- order has on its way now and what was booked for it before (stock_ongoing_booked).
-- An open order is DRAFT, SENT or PARTIALLY_RECEIVED; each line counts
-- ordered - received, never below 0.
CREATE TABLE stock_ongoing_daily_reports (
  day          DATE   NOT NULL,
  warehouse_id UUID   NOT NULL,
  product_id   UUID   NOT NULL,
  qty          BIGINT NOT NULL,  -- base units, signed
  PRIMARY KEY (warehouse_id, day, product_id)
);

CREATE TABLE stock_ongoing_booked (
  purchase_order_id UUID   NOT NULL,
  product_id        UUID   NOT NULL,
  warehouse_id      UUID   NOT NULL,
  qty               BIGINT NOT NULL,
  PRIMARY KEY (purchase_order_id, product_id)
);

-- +goose Down
DROP TABLE IF EXISTS stock_ongoing_booked;
DROP TABLE IF EXISTS stock_ongoing_daily_reports;
DROP TABLE IF EXISTS stock_daily_reports;
