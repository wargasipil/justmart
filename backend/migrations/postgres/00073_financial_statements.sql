-- +goose Up
-- Laporan keuangan per SAK EMKM (F6c), on top of Keuangan (00066), its gaps
-- (00071) and credit sales (00072). Still one money model: money that moves is
-- a financial_account_entries row; the statements are computed from the
-- shop's records, so only the two things no other table records are new.
--
-- 1. fixed_assets: the aset tetap register (historical cost, straight-line
--    monthly depreciation over useful_life_months down to residual_value).
--    Dates are shop-local "YYYY-MM-DD" strings ('' = not disposed of).
--    account_id NULL = paid by the owner (capital); otherwise entry_id is the
--    FIXED_ASSET entry that paid for it.
-- 2. tax_payments: PPh Final payments (setoran) per tax month "YYYY-MM", each
--    with its TAX_PAYMENT entry. The tax owed itself is computed from sales.
-- 3. financial_account_entries.fixed_asset_id / tax_payment_id link those
--    entries to their rows.
-- The PPh Final settings and the CaLK texts live in app_settings (keys
-- pph_final_* and statement_*), so no settings table.
CREATE TABLE fixed_assets (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT NOT NULL,
  category            TEXT NOT NULL DEFAULT '',
  purchase_date       TEXT NOT NULL,
  cost                BIGINT NOT NULL CHECK (cost > 0),
  useful_life_months  INTEGER NOT NULL CHECK (useful_life_months > 0),
  residual_value      BIGINT NOT NULL DEFAULT 0 CHECK (residual_value >= 0),
  disposed_date       TEXT NOT NULL DEFAULT '',
  disposal_amount     BIGINT NOT NULL DEFAULT 0 CHECK (disposal_amount >= 0),
  account_id          UUID NULL REFERENCES financial_accounts(id),
  entry_id            UUID NULL REFERENCES financial_account_entries(id),
  disposal_account_id UUID NULL REFERENCES financial_accounts(id),
  disposal_entry_id   UUID NULL REFERENCES financial_account_entries(id),
  note                TEXT NOT NULL DEFAULT '',
  created_by          UUID NOT NULL REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX fixed_assets_purchase_idx ON fixed_assets (purchase_date, id);

CREATE TABLE tax_payments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period      TEXT NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount > 0),
  account_id  UUID NOT NULL REFERENCES financial_accounts(id),
  entry_id    UUID NULL REFERENCES financial_account_entries(id),
  paid_at     TIMESTAMPTZ NOT NULL,
  ntpn        TEXT NOT NULL DEFAULT '',
  note        TEXT NOT NULL DEFAULT '',
  actor_id    UUID NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tax_payments_period_idx ON tax_payments (period, paid_at);

ALTER TABLE financial_account_entries ADD COLUMN fixed_asset_id UUID NULL REFERENCES fixed_assets(id);
ALTER TABLE financial_account_entries ADD COLUMN tax_payment_id UUID NULL REFERENCES tax_payments(id);

-- +goose Down
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS tax_payment_id;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS fixed_asset_id;
DROP TABLE IF EXISTS tax_payments;
DROP TABLE IF EXISTS fixed_assets;
