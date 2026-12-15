-- +goose Up
-- Credit sales and receivables (F6b, "Tempo / Belum lunas"), on top of
-- Keuangan (00066) and its gaps (00071). Still one money model: money that
-- moves is a financial_account_entries row posted from an event.
--
-- 1. A sale may complete on credit: is_credit, a due date (a shop-local
--    "YYYY-MM-DD", '' = not a credit sale) and an optional down payment.
--    settled_amount is the money received for the sale so far: the total for a
--    sale paid at the till, the down payment plus every received payment for a
--    credit sale. Outstanding = total - settled_amount (credit sales only).
-- 2. sale_payments keeps every payment received later ("Terima pembayaran").
--    account_id NULL = recorded but not posted (no account set up).
-- 3. financial_account_entries.sale_payment_id links a RECEIVABLE entry (and
--    the refund of that payment) to its sale_payments row.
ALTER TABLE sales ADD COLUMN is_credit      BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE sales ADD COLUMN due_date       TEXT    NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN down_payment   BIGINT  NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN settled_amount BIGINT  NOT NULL DEFAULT 0;

-- Every sale finished before credit existed was paid in full at the till.
UPDATE sales SET settled_amount = total WHERE status IN ('COMPLETED', 'REFUNDED');

CREATE INDEX sales_credit_idx ON sales (customer_id, due_date) WHERE is_credit;

CREATE TABLE sale_payments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id        UUID NOT NULL REFERENCES sales(id),
  amount         BIGINT NOT NULL CHECK (amount > 0),
  account_id     UUID NULL REFERENCES financial_accounts(id),
  payment_source TEXT NOT NULL DEFAULT '',  -- CASH | NON_CASH when the takings account was used, '' otherwise
  paid_at        TIMESTAMPTZ NOT NULL,
  note           TEXT NOT NULL DEFAULT '',
  user_id        UUID NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sale_payments_sale_idx ON sale_payments (sale_id, paid_at);

ALTER TABLE financial_account_entries ADD COLUMN sale_payment_id UUID NULL REFERENCES sale_payments(id);
CREATE INDEX financial_account_entries_sale_payment_idx ON financial_account_entries (sale_payment_id)
  WHERE sale_payment_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS financial_account_entries_sale_payment_idx;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS sale_payment_id;
DROP TABLE IF EXISTS sale_payments;
DROP INDEX IF EXISTS sales_credit_idx;
ALTER TABLE sales DROP COLUMN IF EXISTS settled_amount;
ALTER TABLE sales DROP COLUMN IF EXISTS down_payment;
ALTER TABLE sales DROP COLUMN IF EXISTS due_date;
ALTER TABLE sales DROP COLUMN IF EXISTS is_credit;
