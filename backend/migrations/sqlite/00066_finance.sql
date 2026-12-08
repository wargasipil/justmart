-- +goose Up
-- Mirror of postgres 00066_finance.sql (SQLite dialect). See that file for
-- what every table and column means. All new tables, plus two nullable
-- ADD COLUMNs on warehouses (no default, so no table rebuild).
CREATE TABLE financial_accounts (
    id             TEXT PRIMARY KEY NOT NULL,
    type           TEXT NOT NULL,
    name           TEXT NOT NULL CHECK (name <> ''),
    provider       TEXT NOT NULL DEFAULT '',
    account_number TEXT NOT NULL DEFAULT '',
    holder_name    TEXT NOT NULL DEFAULT '',
    description    TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
    balance        INTEGER NOT NULL DEFAULT 0,
    entry_seq      INTEGER NOT NULL DEFAULT 0,
    reconciled_at  DATETIME NULL,
    created_by     TEXT NOT NULL REFERENCES users(id),
    created_at     DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at     DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX financial_accounts_name_uniq ON financial_accounts (lower(name));
CREATE INDEX financial_accounts_status_idx ON financial_accounts (status, type);

CREATE TABLE supplier_payments (
    id                TEXT PRIMARY KEY NOT NULL,
    purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
    amount            INTEGER NOT NULL CHECK (amount > 0),
    account_id        TEXT NULL REFERENCES financial_accounts(id),
    paid_at           DATETIME NOT NULL,
    note              TEXT NOT NULL DEFAULT '',
    user_id           TEXT NOT NULL REFERENCES users(id),
    created_at        DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX supplier_payments_po_idx ON supplier_payments (purchase_order_id, paid_at);

CREATE TABLE financial_account_entries (
    id                  TEXT PRIMARY KEY NOT NULL,
    account_id          TEXT NOT NULL REFERENCES financial_accounts(id),
    seq                 INTEGER NOT NULL,
    kind                TEXT NOT NULL,
    amount              INTEGER NOT NULL,
    balance_after       INTEGER NOT NULL,
    occurred_at         DATETIME NOT NULL,
    note                TEXT NOT NULL DEFAULT '',
    actor_id            TEXT NULL REFERENCES users(id),
    group_id            TEXT NULL,
    counter_account_id  TEXT NULL REFERENCES financial_accounts(id),
    sale_id             TEXT NULL REFERENCES sales(id),
    supplier_payment_id TEXT NULL REFERENCES supplier_payments(id),
    warehouse_id        TEXT NULL REFERENCES warehouses(id),
    created_at          DATETIME NOT NULL DEFAULT (datetime('now')),
    CONSTRAINT financial_account_entries_amount_check CHECK (amount <> 0 OR kind = 'OPENING_BALANCE'),
    CONSTRAINT financial_account_entries_seq_uniq UNIQUE (account_id, seq)
);
CREATE INDEX financial_account_entries_occurred_idx ON financial_account_entries (account_id, occurred_at);
CREATE INDEX financial_account_entries_day_idx ON financial_account_entries (occurred_at);
CREATE INDEX financial_account_entries_sale_idx ON financial_account_entries (sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX financial_account_entries_payment_idx ON financial_account_entries (supplier_payment_id) WHERE supplier_payment_id IS NOT NULL;

ALTER TABLE warehouses ADD COLUMN cash_account_id TEXT NULL REFERENCES financial_accounts(id);
ALTER TABLE warehouses ADD COLUMN non_cash_account_id TEXT NULL REFERENCES financial_accounts(id);

CREATE TABLE event_outbox (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    topic         TEXT NOT NULL,
    payload       TEXT NOT NULL,
    created_at    DATETIME NOT NULL DEFAULT (datetime('now')),
    published_at  DATETIME NULL,
    publish_count INTEGER NOT NULL DEFAULT 0,
    done_at       DATETIME NULL
);
CREATE INDEX event_outbox_pending_idx ON event_outbox (id) WHERE done_at IS NULL;

CREATE TABLE event_consumed (
    outbox_id   INTEGER NOT NULL REFERENCES event_outbox(id),
    subscriber  TEXT NOT NULL,
    consumed_at DATETIME NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (outbox_id, subscriber)
);

-- +goose Down
DROP TABLE IF EXISTS event_consumed;
DROP TABLE IF EXISTS event_outbox;
ALTER TABLE warehouses DROP COLUMN non_cash_account_id;
ALTER TABLE warehouses DROP COLUMN cash_account_id;
DROP TABLE IF EXISTS financial_account_entries;
DROP TABLE IF EXISTS supplier_payments;
DROP TABLE IF EXISTS financial_accounts;
