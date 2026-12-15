-- +goose Up
-- Keuangan gaps (F6a), on top of 00066_finance. Still one money model: every
-- movement is a financial_account_entries row posted through finance.post.
--
-- 1. Other income / expenses carry a category from a small editable list
--    (finance_categories) and an optional counterparty. Entry kinds INCOME,
--    EXPENSE and TRANSFER_FEE are new values of the unchecked `kind` column.
-- 2. "Batalkan transaksi" never edits a row: it posts a new entry of the same
--    kind and the opposite sign whose reversal_of names the entry it undoes.
--    The partial unique index makes a second reversal of one entry
--    impossible.
-- 3. An event-fed entry dated inside a closed period books on the first open
--    day; original_occurred_at keeps the day it really happened.
-- 4. Every reconcile leaves a financial_account_reconciliations row (booked or
--    only recorded), with the cash count when there was one.
-- 5. Tutup buku: finance_books is a single row holding closed_through (a
--    shop-local date, '' = nothing closed); finance_book_closings logs every
--    close / reopen.
CREATE TABLE finance_categories (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind       TEXT NOT NULL,                 -- INCOME | EXPENSE (validated by the service)
  name       TEXT NOT NULL CHECK (name <> ''),
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A name is unique (case-insensitively) within its list, archived included,
-- so restoring an archived category can never clash.
CREATE UNIQUE INDEX finance_categories_name_uniq ON finance_categories (kind, lower(name));

INSERT INTO finance_categories (id, kind, name) VALUES
  ('00000000-0000-4000-8000-00000000fc01', 'EXPENSE', 'Listrik & air'),
  ('00000000-0000-4000-8000-00000000fc02', 'EXPENSE', 'Gaji'),
  ('00000000-0000-4000-8000-00000000fc03', 'EXPENSE', 'Sewa'),
  ('00000000-0000-4000-8000-00000000fc04', 'EXPENSE', 'Transport'),
  ('00000000-0000-4000-8000-00000000fc05', 'EXPENSE', 'Perlengkapan'),
  ('00000000-0000-4000-8000-00000000fc06', 'EXPENSE', 'Lain-lain'),
  ('00000000-0000-4000-8000-00000000fc11', 'INCOME', 'Lain-lain');

ALTER TABLE financial_account_entries ADD COLUMN category_id UUID NULL REFERENCES finance_categories(id);
ALTER TABLE financial_account_entries ADD COLUMN counterparty TEXT NOT NULL DEFAULT '';
ALTER TABLE financial_account_entries ADD COLUMN reversal_of UUID NULL REFERENCES financial_account_entries(id);
ALTER TABLE financial_account_entries ADD COLUMN original_occurred_at TIMESTAMPTZ NULL;
CREATE UNIQUE INDEX financial_account_entries_reversal_uniq ON financial_account_entries (reversal_of)
  WHERE reversal_of IS NOT NULL;
CREATE INDEX financial_account_entries_group_idx ON financial_account_entries (group_id)
  WHERE group_id IS NOT NULL;

CREATE TABLE financial_account_reconciliations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES financial_accounts(id),
  statement_at   TIMESTAMPTZ NOT NULL,
  book_balance   BIGINT NOT NULL,
  actual_balance BIGINT NOT NULL,
  difference     BIGINT NOT NULL,
  booked         BOOLEAN NOT NULL DEFAULT FALSE,
  entry_id       UUID NULL REFERENCES financial_account_entries(id),
  note           TEXT NOT NULL DEFAULT '',
  cash_count     TEXT NOT NULL DEFAULT '',  -- JSON [{"denomination":..,"count":..}], '' = no count
  actor_id       UUID NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX financial_account_reconciliations_account_idx
  ON financial_account_reconciliations (account_id, created_at);

CREATE TABLE finance_books (
  id             INTEGER PRIMARY KEY CHECK (id = 1),
  closed_through TEXT NOT NULL DEFAULT '',
  updated_at     TIMESTAMPTZ NULL
);
INSERT INTO finance_books (id, closed_through) VALUES (1, '');

CREATE TABLE finance_book_closings (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reopen                  BOOLEAN NOT NULL DEFAULT FALSE,
  closed_through          TEXT NOT NULL DEFAULT '',
  previous_closed_through TEXT NOT NULL DEFAULT '',
  reason                  TEXT NOT NULL DEFAULT '',
  actor_id                UUID NOT NULL REFERENCES users(id),
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX finance_book_closings_created_idx ON finance_book_closings (created_at);

-- +goose Down
DROP TABLE IF EXISTS finance_book_closings;
DROP TABLE IF EXISTS finance_books;
DROP TABLE IF EXISTS financial_account_reconciliations;
DROP INDEX IF EXISTS financial_account_entries_group_idx;
DROP INDEX IF EXISTS financial_account_entries_reversal_uniq;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS original_occurred_at;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS reversal_of;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS counterparty;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS category_id;
DROP TABLE IF EXISTS finance_categories;
