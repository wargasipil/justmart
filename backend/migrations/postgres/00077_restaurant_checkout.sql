-- +goose Up
-- Service charge, split payment and open orders (card R3: restaurant v1,
-- decisions 4 and 9 and the "Bayar dulu / Bayar nanti" setting).
--
-- 1. Service charge ("Servis", decision 4): a percentage of the bill after
--    discounts, the shop's own income ("Pendapatan servis"), never a tax.
--    The rate is a setting (app_settings service_charge_bp); a sale keeps
--    the rate it was charged at (bp, 500 = 5%) and the resolved amount, which
--    is part of total. 0 / 0 for every sale before this and every sale of a
--    shop that charges none.
ALTER TABLE sales ADD COLUMN service_charge_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN service_charge BIGINT NOT NULL DEFAULT 0;

-- 2. Open orders ("Bayar nanti"): a DRAFT sale sent to the kitchen before it
--    is paid. sent_at marks it sent (NULL = an ordinary cart), queue_no is the
--    number called out (A-027: per warehouse per shop-local day), order_name
--    the name the order is called by. A sent order is never swept as an
--    abandoned cart.
ALTER TABLE sales ADD COLUMN sent_at TIMESTAMPTZ;
ALTER TABLE sales ADD COLUMN queue_no INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN order_name TEXT NOT NULL DEFAULT '';
CREATE INDEX sales_open_orders_idx ON sales(warehouse_id, sent_at) WHERE status = 'DRAFT' AND sent_at IS NOT NULL;

CREATE TABLE order_queue_counters (
    warehouse_id UUID    NOT NULL,
    day          TEXT    NOT NULL, -- shop-local 'YYYY-MM-DD'
    last_no      INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (warehouse_id, day)
);

-- 3. Tenders (split payment, decision 9: restaurant only): how one bill was
--    paid when it was paid with several methods (Tunai + QRIS + Kartu). One
--    row per tender; amounts sum to the sale's total. received = the cash
--    handed over for a CASH tender (change = received - amount), else the
--    amount. account_id = the Keuangan account the tender went to (resolved
--    at completion; NULL = none set up: it posts nothing). method is checked
--    by the service, not a CHECK (a new method must not need a table rebuild).
CREATE TABLE sale_tenders (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id        UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    method         TEXT NOT NULL,
    payment_source TEXT NOT NULL,
    amount         BIGINT NOT NULL,
    received       BIGINT NOT NULL DEFAULT 0,
    account_id     UUID REFERENCES financial_accounts(id),
    sort_order     INTEGER NOT NULL DEFAULT 0,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sale_tenders_sale_idx ON sale_tenders(sale_id);

-- 4. The Sales report counts the service charge apart (Analitik's
--    "Pendapatan servis"). History holds none, so no rebuild is needed.
ALTER TABLE sale_daily_reports ADD COLUMN service_charge BIGINT NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE sale_daily_reports DROP COLUMN IF EXISTS service_charge;
DROP TABLE IF EXISTS sale_tenders;
DROP TABLE IF EXISTS order_queue_counters;
DROP INDEX IF EXISTS sales_open_orders_idx;
ALTER TABLE sales DROP COLUMN IF EXISTS order_name;
ALTER TABLE sales DROP COLUMN IF EXISTS queue_no;
ALTER TABLE sales DROP COLUMN IF EXISTS sent_at;
ALTER TABLE sales DROP COLUMN IF EXISTS service_charge;
ALTER TABLE sales DROP COLUMN IF EXISTS service_charge_bp;
