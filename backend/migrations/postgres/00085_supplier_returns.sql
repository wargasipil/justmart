-- +goose Up
-- Supplier returns ("Retur ke pemasok", card RT1). The purchase return of
-- 00043 becomes ONE return model that can start from any lot, with or without
-- a restock order, for ONE supplier:
--
--   Disiapkan (PREPARED)  the qty is held on its lot: not sellable, still the
--                         shop's stock (no movement; readers subtract it)
--   Dikirim   (SENT)      the goods left: a PURCHASE_RETURN movement tagged
--                         with the return line
--   Selesai   (DONE)      every line settled: replacement goods (a new lot),
--                         or an agreed money amount as Uang kembali (account),
--                         Saldo di pemasok (supplier credit) or Potong
--                         tagihan (an unpaid order of that supplier); a gap
--                         is Kerugian retur
--   Batal     (CANCELLED) only from Disiapkan; the hold is released
--
-- Every return made before this migration carries over unchanged in meaning:
-- DONE, is_legacy, settled as Potong tagihan on its own order (a settlement
-- row whose id is the return's own id). Its accounting stays where it was
-- (the untagged PURCHASE_RETURN movement lowered that order's debt).

ALTER TABLE purchase_returns ALTER COLUMN purchase_order_id DROP NOT NULL;
ALTER TABLE purchase_returns ADD COLUMN supplier_id   UUID NULL REFERENCES suppliers(id);
ALTER TABLE purchase_returns ADD COLUMN status        TEXT NOT NULL DEFAULT 'PREPARED';
ALTER TABLE purchase_returns ADD COLUMN is_legacy     BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE purchase_returns ADD COLUMN sent_at       TIMESTAMPTZ NULL;
ALTER TABLE purchase_returns ADD COLUMN sent_by       UUID NULL REFERENCES users(id);
ALTER TABLE purchase_returns ADD COLUMN done_at       TIMESTAMPTZ NULL;
ALTER TABLE purchase_returns ADD COLUMN cancelled_at  TIMESTAMPTZ NULL;
ALTER TABLE purchase_returns ADD COLUMN cancelled_by  UUID NULL REFERENCES users(id);
ALTER TABLE purchase_returns ADD COLUMN cancel_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_returns ADD COLUMN updated_at    TIMESTAMPTZ NOT NULL DEFAULT now();

UPDATE purchase_returns r
   SET supplier_id = po.supplier_id, status = 'DONE', is_legacy = TRUE,
       sent_at = r.created_at, sent_by = r.returned_by, done_at = r.created_at,
       updated_at = r.created_at
  FROM purchase_orders po
 WHERE po.id = r.purchase_order_id;

CREATE INDEX purchase_returns_supplier_idx ON purchase_returns(supplier_id, created_at);
CREATE INDEX purchase_returns_status_idx   ON purchase_returns(status, sent_at);

-- One settling round ("Selesaikan"). money_form: '' (goods only) | REFUND
-- (Uang kembali into account_id) | CREDIT (Saldo di pemasok) | BILL (Potong
-- tagihan on purchase_order_id).
CREATE TABLE purchase_return_settlements (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_return_id UUID NOT NULL REFERENCES purchase_returns(id),
  money_form         TEXT NOT NULL DEFAULT '',
  account_id         UUID NULL REFERENCES financial_accounts(id),
  purchase_order_id  UUID NULL REFERENCES purchase_orders(id),
  money_amount       BIGINT NOT NULL DEFAULT 0,
  replaced_value     BIGINT NOT NULL DEFAULT 0,
  loss_amount        BIGINT NOT NULL DEFAULT 0,
  settled_at         TIMESTAMPTZ NOT NULL,
  note               TEXT NOT NULL DEFAULT '',
  user_id            UUID NOT NULL REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX purchase_return_settlements_return_idx ON purchase_return_settlements(purchase_return_id);
CREATE INDEX purchase_return_settlements_po_idx     ON purchase_return_settlements(purchase_order_id) WHERE purchase_order_id IS NOT NULL;

ALTER TABLE purchase_return_items ALTER COLUMN purchase_receipt_item_id DROP NOT NULL;
ALTER TABLE purchase_return_items ALTER COLUMN purchase_order_item_id DROP NOT NULL;
ALTER TABLE purchase_return_items ADD COLUMN reason                 TEXT   NOT NULL DEFAULT '';
ALTER TABLE purchase_return_items ADD COLUMN note                   TEXT   NOT NULL DEFAULT '';
ALTER TABLE purchase_return_items ADD COLUMN value                  BIGINT NOT NULL DEFAULT 0;
ALTER TABLE purchase_return_items ADD COLUMN settlement_id          UUID NULL REFERENCES purchase_return_settlements(id);
ALTER TABLE purchase_return_items ADD COLUMN settle_kind            TEXT   NOT NULL DEFAULT '';
ALTER TABLE purchase_return_items ADD COLUMN settled_amount         BIGINT NOT NULL DEFAULT 0;
ALTER TABLE purchase_return_items ADD COLUMN loss_amount            BIGINT NOT NULL DEFAULT 0;
ALTER TABLE purchase_return_items ADD COLUMN replacement_product_id UUID NULL REFERENCES products(id);
ALTER TABLE purchase_return_items ADD COLUMN replacement_batch_id   UUID NULL REFERENCES batches(id);
ALTER TABLE purchase_return_items ADD COLUMN replacement_qty        INTEGER NOT NULL DEFAULT 0;
CREATE INDEX purchase_return_items_batch_idx ON purchase_return_items(batch_id);

-- Carry over: one Potong tagihan settlement per old return, on its order.
INSERT INTO purchase_return_settlements (id, purchase_return_id, money_form, purchase_order_id,
    money_amount, settled_at, note, user_id, created_at)
  SELECT id, id, 'BILL', purchase_order_id, refund_amount, created_at, '', returned_by, created_at
    FROM purchase_returns WHERE is_legacy;
UPDATE purchase_return_items i
   SET value = i.qty * i.unit_cost_price, settlement_id = i.purchase_return_id,
       settle_kind = 'MONEY', settled_amount = i.qty * i.unit_cost_price,
       reason = r.reason
  FROM purchase_returns r
 WHERE r.id = i.purchase_return_id AND r.is_legacy;
-- A line credited at the lot's pack price: keep the line values summing to
-- what the order was credited (the difference sits on the return's first line).
UPDATE purchase_return_items i
   SET value = i.value + d.diff, settled_amount = i.settled_amount + d.diff
  FROM (SELECT r.id AS rid, r.refund_amount - COALESCE(SUM(x.qty * x.unit_cost_price), 0) AS diff,
               MIN(x.id::text) AS first_id
          FROM purchase_returns r JOIN purchase_return_items x ON x.purchase_return_id = r.id
         WHERE r.is_legacy GROUP BY r.id, r.refund_amount) d
 WHERE i.purchase_return_id = d.rid AND i.id::text = d.first_id AND d.diff <> 0;

-- The movements a supplier return writes (sent goods out, replacement in).
ALTER TABLE stock_movements ADD COLUMN purchase_return_item_id UUID NULL REFERENCES purchase_return_items(id);
CREATE INDEX stock_movements_return_item_idx ON stock_movements(purchase_return_item_id) WHERE purchase_return_item_id IS NOT NULL;

-- Money the supplier pays the shop: Uang kembali on a return (source RETURN)
-- or "Cairkan saldo" out of the supplier credit (source CREDIT). Keuangan
-- posts it (kind SUPPLIER_REFUND) from the supplier_refund_recorded event.
CREATE TABLE supplier_refunds (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id              UUID NOT NULL REFERENCES suppliers(id),
  source                   TEXT NOT NULL,
  amount                   BIGINT NOT NULL CHECK (amount > 0),
  account_id               UUID NOT NULL REFERENCES financial_accounts(id),
  purchase_return_settlement_id UUID NULL REFERENCES purchase_return_settlements(id),
  received_at              TIMESTAMPTZ NOT NULL,
  note                     TEXT NOT NULL DEFAULT '',
  user_id                  UUID NOT NULL REFERENCES users(id),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX supplier_refunds_supplier_idx ON supplier_refunds(supplier_id, received_at);

-- Supplier credit ("Saldo di pemasok"): append-only, balance_after per
-- supplier in seq order. kind RETURN (+, from a settled return), PAYMENT (-,
-- used on a payment), CASHOUT (-, Cairkan saldo).
CREATE TABLE supplier_credit_entries (
  id                            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id                   UUID NOT NULL REFERENCES suppliers(id),
  seq                           BIGINT NOT NULL,
  kind                          TEXT NOT NULL,
  amount                        BIGINT NOT NULL CHECK (amount <> 0),
  balance_after                 BIGINT NOT NULL,
  occurred_at                   TIMESTAMPTZ NOT NULL,
  purchase_return_id            UUID NULL REFERENCES purchase_returns(id),
  purchase_return_settlement_id UUID NULL REFERENCES purchase_return_settlements(id),
  supplier_payment_id           UUID NULL REFERENCES supplier_payments(id),
  supplier_refund_id            UUID NULL REFERENCES supplier_refunds(id),
  purchase_order_id             UUID NULL REFERENCES purchase_orders(id),
  note                          TEXT NOT NULL DEFAULT '',
  user_id                       UUID NOT NULL REFERENCES users(id),
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (supplier_id, seq)
);
CREATE INDEX supplier_credit_entries_occurred_idx ON supplier_credit_entries(supplier_id, occurred_at);

-- A payment may use supplier credit: amount = the whole payment, credit_amount
-- = the part taken from the credit (the rest left an account, or outside).
ALTER TABLE supplier_payments ADD COLUMN credit_amount BIGINT NOT NULL DEFAULT 0;

ALTER TABLE financial_account_entries ADD COLUMN supplier_refund_id UUID NULL REFERENCES supplier_refunds(id);
CREATE INDEX financial_account_entries_supplier_refund_idx ON financial_account_entries(supplier_refund_id) WHERE supplier_refund_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS financial_account_entries_supplier_refund_idx;
ALTER TABLE financial_account_entries DROP COLUMN IF EXISTS supplier_refund_id;
ALTER TABLE supplier_payments DROP COLUMN IF EXISTS credit_amount;
DROP TABLE IF EXISTS supplier_credit_entries;
DROP TABLE IF EXISTS supplier_refunds;
DROP INDEX IF EXISTS stock_movements_return_item_idx;
ALTER TABLE stock_movements DROP COLUMN IF EXISTS purchase_return_item_id;
DELETE FROM purchase_return_items WHERE purchase_return_id IN (SELECT id FROM purchase_returns WHERE NOT is_legacy);
DELETE FROM purchase_return_settlements WHERE purchase_return_id IN (SELECT id FROM purchase_returns WHERE NOT is_legacy);
DELETE FROM purchase_returns WHERE NOT is_legacy;
DROP INDEX IF EXISTS purchase_return_items_batch_idx;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS replacement_qty;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS replacement_batch_id;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS replacement_product_id;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS loss_amount;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS settled_amount;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS settle_kind;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS settlement_id;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS value;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS note;
ALTER TABLE purchase_return_items DROP COLUMN IF EXISTS reason;
ALTER TABLE purchase_return_items ALTER COLUMN purchase_order_item_id SET NOT NULL;
ALTER TABLE purchase_return_items ALTER COLUMN purchase_receipt_item_id SET NOT NULL;
DROP TABLE IF EXISTS purchase_return_settlements;
DROP INDEX IF EXISTS purchase_returns_status_idx;
DROP INDEX IF EXISTS purchase_returns_supplier_idx;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS updated_at;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS cancel_reason;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS cancelled_by;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS cancelled_at;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS done_at;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS sent_by;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS sent_at;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS is_legacy;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS status;
ALTER TABLE purchase_returns DROP COLUMN IF EXISTS supplier_id;
ALTER TABLE purchase_returns ALTER COLUMN purchase_order_id SET NOT NULL;
