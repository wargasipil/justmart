-- +goose Up
-- Mirror of postgres 00073_financial_statements.sql (SQLite dialect). See that
-- file for what every table and column means. New tables and plain nullable
-- ADD COLUMNs, so no table rebuild.
CREATE TABLE fixed_assets (
    id                  TEXT PRIMARY KEY NOT NULL,
    name                TEXT NOT NULL,
    category            TEXT NOT NULL DEFAULT '',
    purchase_date       TEXT NOT NULL,
    cost                INTEGER NOT NULL CHECK (cost > 0),
    useful_life_months  INTEGER NOT NULL CHECK (useful_life_months > 0),
    residual_value      INTEGER NOT NULL DEFAULT 0 CHECK (residual_value >= 0),
    disposed_date       TEXT NOT NULL DEFAULT '',
    disposal_amount     INTEGER NOT NULL DEFAULT 0 CHECK (disposal_amount >= 0),
    account_id          TEXT NULL REFERENCES financial_accounts(id),
    entry_id            TEXT NULL REFERENCES financial_account_entries(id),
    disposal_account_id TEXT NULL REFERENCES financial_accounts(id),
    disposal_entry_id   TEXT NULL REFERENCES financial_account_entries(id),
    note                TEXT NOT NULL DEFAULT '',
    created_by          TEXT NOT NULL REFERENCES users(id),
    created_at          DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at          DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX fixed_assets_purchase_idx ON fixed_assets (purchase_date, id);

CREATE TABLE tax_payments (
    id          TEXT PRIMARY KEY NOT NULL,
    period      TEXT NOT NULL,
    amount      INTEGER NOT NULL CHECK (amount > 0),
    account_id  TEXT NOT NULL REFERENCES financial_accounts(id),
    entry_id    TEXT NULL REFERENCES financial_account_entries(id),
    paid_at     DATETIME NOT NULL,
    ntpn        TEXT NOT NULL DEFAULT '',
    note        TEXT NOT NULL DEFAULT '',
    actor_id    TEXT NOT NULL REFERENCES users(id),
    created_at  DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX tax_payments_period_idx ON tax_payments (period, paid_at);

ALTER TABLE financial_account_entries ADD COLUMN fixed_asset_id TEXT NULL REFERENCES fixed_assets(id);
ALTER TABLE financial_account_entries ADD COLUMN tax_payment_id TEXT NULL REFERENCES tax_payments(id);

-- +goose Down
ALTER TABLE financial_account_entries DROP COLUMN tax_payment_id;
ALTER TABLE financial_account_entries DROP COLUMN fixed_asset_id;
DROP TABLE IF EXISTS tax_payments;
DROP TABLE IF EXISTS fixed_assets;
