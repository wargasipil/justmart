-- +goose Up
-- Keuangan (financial accounts), adapted from warehouse_revamp's Financial
-- Account. An account is money the shop holds (a cash box, a bank account, an
-- e-wallet). Its balance only moves together with an entry row; an entry is
-- never edited or deleted, a mistake is corrected by a new one (reconcile).
--
-- type and kind carry NO CHECK constraint on purpose: v2 adds kinds (expenses,
-- supplier refunds), and on SQLite a CHECK change is a full table rebuild. The
-- service validates both (finance/convert.go).
CREATE TABLE financial_accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type           TEXT NOT NULL,                       -- CASH | BANK | EWALLET
  name           TEXT NOT NULL CHECK (name <> ''),
  provider       TEXT NOT NULL DEFAULT '',            -- bank / wallet name, e.g. BCA
  account_number TEXT NOT NULL DEFAULT '',
  holder_name    TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  balance        BIGINT NOT NULL DEFAULT 0,           -- whole rupiah; may go below zero
  entry_seq      BIGINT NOT NULL DEFAULT 0,           -- last entries.seq for this account
  reconciled_at  TIMESTAMPTZ NULL,
  created_by     UUID NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX financial_accounts_name_uniq ON financial_accounts (lower(name));
CREATE INDEX financial_accounts_status_idx ON financial_accounts (status, type);

-- Supplier payment history (CLAUDE.md's planned purchase_payments). One row per
-- PayPurchase from now on; purchase_orders.paid_amount stays the running total
-- (older payments have no row). account_id NULL = paid outside the accounts.
CREATE TABLE supplier_payments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL REFERENCES purchase_orders(id),
  amount            BIGINT NOT NULL CHECK (amount > 0),
  account_id        UUID NULL REFERENCES financial_accounts(id),
  paid_at           TIMESTAMPTZ NOT NULL,
  note              TEXT NOT NULL DEFAULT '',
  user_id           UUID NOT NULL REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX supplier_payments_po_idx ON supplier_payments (purchase_order_id, paid_at);

-- The account statement. amount is signed (+ money in); balance_after is the
-- balance right after this row, in seq order (entry order, not occurred_at
-- order: a back-dated row keeps its place in the sequence).
CREATE TABLE financial_account_entries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id          UUID NOT NULL REFERENCES financial_accounts(id),
  seq                 BIGINT NOT NULL,
  kind                TEXT NOT NULL,   -- OPENING_BALANCE TRANSFER CAPITAL ADJUSTMENT SALE SALE_REFUND SUPPLIER_PAYMENT
  amount              BIGINT NOT NULL,
  balance_after       BIGINT NOT NULL,
  occurred_at         TIMESTAMPTZ NOT NULL,           -- when the money moved (the report's day)
  note                TEXT NOT NULL DEFAULT '',
  actor_id            UUID NULL REFERENCES users(id), -- NULL = posted from an event
  group_id            UUID NULL,                      -- the two legs of a transfer
  counter_account_id  UUID NULL REFERENCES financial_accounts(id),
  sale_id             UUID NULL REFERENCES sales(id),
  supplier_payment_id UUID NULL REFERENCES supplier_payments(id),
  warehouse_id        UUID NULL REFERENCES warehouses(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT financial_account_entries_amount_check CHECK (amount <> 0 OR kind = 'OPENING_BALANCE'),
  CONSTRAINT financial_account_entries_seq_uniq UNIQUE (account_id, seq)
);
CREATE INDEX financial_account_entries_occurred_idx ON financial_account_entries (account_id, occurred_at);
CREATE INDEX financial_account_entries_day_idx ON financial_account_entries (occurred_at);
CREATE INDEX financial_account_entries_sale_idx ON financial_account_entries (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX financial_account_entries_payment_idx ON financial_account_entries (supplier_payment_id) WHERE supplier_payment_id IS NOT NULL;

-- Where each warehouse's takings go: CASH sales -> cash_account_id, NON_CASH
-- sales -> non_cash_account_id. NULL = not set up, that sale posts nothing.
ALTER TABLE warehouses ADD COLUMN cash_account_id UUID NULL REFERENCES financial_accounts(id);
ALTER TABLE warehouses ADD COLUMN non_cash_account_id UUID NULL REFERENCES financial_accounts(id);

-- Transactional outbox for the in-process event bus (internal/events). A row
-- is written in the SAME transaction as the change it announces; the relay
-- publishes it to the embedded san_message broker; each subscriber claims
-- (outbox_id, subscriber) in event_consumed inside the transaction that
-- applies it. done_at = every subscriber of the topic has applied it; until
-- then the relay republishes it, so a lost broker event is never lost money.
CREATE TABLE event_outbox (
  id            BIGSERIAL PRIMARY KEY,
  topic         TEXT NOT NULL,
  payload       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at  TIMESTAMPTZ NULL,
  publish_count INTEGER NOT NULL DEFAULT 0,
  done_at       TIMESTAMPTZ NULL
);
CREATE INDEX event_outbox_pending_idx ON event_outbox (id) WHERE done_at IS NULL;

CREATE TABLE event_consumed (
  outbox_id   BIGINT NOT NULL REFERENCES event_outbox(id),
  subscriber  TEXT NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (outbox_id, subscriber)
);

-- +goose Down
DROP TABLE IF EXISTS event_consumed;
DROP TABLE IF EXISTS event_outbox;
ALTER TABLE warehouses DROP COLUMN IF EXISTS non_cash_account_id;
ALTER TABLE warehouses DROP COLUMN IF EXISTS cash_account_id;
DROP TABLE IF EXISTS financial_account_entries;
DROP TABLE IF EXISTS supplier_payments;
DROP TABLE IF EXISTS financial_accounts;
