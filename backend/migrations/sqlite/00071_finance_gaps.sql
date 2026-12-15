-- +goose Up
-- Mirror of postgres 00071_finance_gaps.sql (SQLite dialect). See that file
-- for what every table and column means. New tables plus plain nullable /
-- defaulted ADD COLUMNs, so no table rebuild.
CREATE TABLE finance_categories (
    id         TEXT PRIMARY KEY NOT NULL,
    kind       TEXT NOT NULL,
    name       TEXT NOT NULL CHECK (name <> ''),
    active     BOOLEAN NOT NULL DEFAULT 1,
    created_at DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX finance_categories_name_uniq ON finance_categories (kind, lower(name));

INSERT INTO finance_categories (id, kind, name) VALUES
    ('00000000-0000-4000-8000-00000000fc01', 'EXPENSE', 'Listrik & air'),
    ('00000000-0000-4000-8000-00000000fc02', 'EXPENSE', 'Gaji'),
    ('00000000-0000-4000-8000-00000000fc03', 'EXPENSE', 'Sewa'),
    ('00000000-0000-4000-8000-00000000fc04', 'EXPENSE', 'Transport'),
    ('00000000-0000-4000-8000-00000000fc05', 'EXPENSE', 'Perlengkapan'),
    ('00000000-0000-4000-8000-00000000fc06', 'EXPENSE', 'Lain-lain'),
    ('00000000-0000-4000-8000-00000000fc11', 'INCOME', 'Lain-lain');

ALTER TABLE financial_account_entries ADD COLUMN category_id TEXT NULL REFERENCES finance_categories(id);
ALTER TABLE financial_account_entries ADD COLUMN counterparty TEXT NOT NULL DEFAULT '';
ALTER TABLE financial_account_entries ADD COLUMN reversal_of TEXT NULL REFERENCES financial_account_entries(id);
ALTER TABLE financial_account_entries ADD COLUMN original_occurred_at DATETIME NULL;
CREATE UNIQUE INDEX financial_account_entries_reversal_uniq ON financial_account_entries (reversal_of)
    WHERE reversal_of IS NOT NULL;
CREATE INDEX financial_account_entries_group_idx ON financial_account_entries (group_id)
    WHERE group_id IS NOT NULL;

CREATE TABLE financial_account_reconciliations (
    id             TEXT PRIMARY KEY NOT NULL,
    account_id     TEXT NOT NULL REFERENCES financial_accounts(id),
    statement_at   DATETIME NOT NULL,
    book_balance   INTEGER NOT NULL,
    actual_balance INTEGER NOT NULL,
    difference     INTEGER NOT NULL,
    booked         BOOLEAN NOT NULL DEFAULT 0,
    entry_id       TEXT NULL REFERENCES financial_account_entries(id),
    note           TEXT NOT NULL DEFAULT '',
    cash_count     TEXT NOT NULL DEFAULT '',
    actor_id       TEXT NOT NULL REFERENCES users(id),
    created_at     DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX financial_account_reconciliations_account_idx
    ON financial_account_reconciliations (account_id, created_at);

CREATE TABLE finance_books (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    closed_through TEXT NOT NULL DEFAULT '',
    updated_at     DATETIME NULL
);
INSERT INTO finance_books (id, closed_through) VALUES (1, '');

CREATE TABLE finance_book_closings (
    id                      TEXT PRIMARY KEY NOT NULL,
    reopen                  BOOLEAN NOT NULL DEFAULT 0,
    closed_through          TEXT NOT NULL DEFAULT '',
    previous_closed_through TEXT NOT NULL DEFAULT '',
    reason                  TEXT NOT NULL DEFAULT '',
    actor_id                TEXT NOT NULL REFERENCES users(id),
    created_at              DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX finance_book_closings_created_idx ON finance_book_closings (created_at);

-- +goose Down
DROP TABLE IF EXISTS finance_book_closings;
DROP TABLE IF EXISTS finance_books;
DROP TABLE IF EXISTS financial_account_reconciliations;
DROP INDEX IF EXISTS financial_account_entries_group_idx;
DROP INDEX IF EXISTS financial_account_entries_reversal_uniq;
ALTER TABLE financial_account_entries DROP COLUMN original_occurred_at;
ALTER TABLE financial_account_entries DROP COLUMN reversal_of;
ALTER TABLE financial_account_entries DROP COLUMN counterparty;
ALTER TABLE financial_account_entries DROP COLUMN category_id;
DROP TABLE IF EXISTS finance_categories;
