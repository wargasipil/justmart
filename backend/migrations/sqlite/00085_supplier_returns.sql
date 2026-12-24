-- +goose NO TRANSACTION
-- Supplier returns ("Retur ke pemasok", card RT1). Same shape as
-- postgres/00085_supplier_returns.sql; read that file for the why.
--
-- SQLite can't drop a NOT NULL, so purchase_returns and purchase_return_items
-- are rebuilt (create-copy-drop-rename, as 00035 / 00075 did for users) with
-- purchase_order_id / purchase_receipt_item_id / purchase_order_item_id
-- nullable and the new columns in place. PRAGMA foreign_keys can't change
-- inside a tx, hence NO TRANSACTION; it is OFF around the drop/rename (row ids
-- are kept, so references stay valid).

-- +goose Up
PRAGMA foreign_keys=OFF;
-- +goose StatementBegin
CREATE TABLE purchase_returns_new (
    id                TEXT PRIMARY KEY NOT NULL,
    return_no         TEXT UNIQUE,
    purchase_order_id TEXT NULL REFERENCES purchase_orders(id),
    warehouse_id      TEXT NOT NULL REFERENCES warehouses(id),
    returned_at       DATE NOT NULL DEFAULT CURRENT_DATE,
    returned_by       TEXT NOT NULL REFERENCES users(id),
    reason            TEXT    NOT NULL DEFAULT '',
    note              TEXT    NOT NULL DEFAULT '',
    refund_amount     INTEGER NOT NULL DEFAULT 0,
    created_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    supplier_id       TEXT NULL REFERENCES suppliers(id),
    status            TEXT NOT NULL DEFAULT 'PREPARED',
    is_legacy         INTEGER NOT NULL DEFAULT 0,
    sent_at           DATETIME NULL,
    sent_by           TEXT NULL REFERENCES users(id),
    done_at           DATETIME NULL,
    cancelled_at      DATETIME NULL,
    cancelled_by      TEXT NULL REFERENCES users(id),
    cancel_reason     TEXT NOT NULL DEFAULT '',
    updated_at        DATETIME NOT NULL DEFAULT (datetime('now'))
);
-- +goose StatementEnd
INSERT INTO purchase_returns_new (id, return_no, purchase_order_id, warehouse_id, returned_at, returned_by,
        reason, note, refund_amount, created_at, supplier_id, status, is_legacy, sent_at, sent_by, done_at, updated_at)
    SELECT r.id, r.return_no, r.purchase_order_id, r.warehouse_id, r.returned_at, r.returned_by,
        r.reason, r.note, r.refund_amount, r.created_at,
        (SELECT po.supplier_id FROM purchase_orders po WHERE po.id = r.purchase_order_id),
        'DONE', 1, r.created_at, r.returned_by, r.created_at, r.created_at
      FROM purchase_returns r;
DROP TABLE purchase_returns;
ALTER TABLE purchase_returns_new RENAME TO purchase_returns;
CREATE INDEX purchase_returns_po_idx       ON purchase_returns(purchase_order_id);
CREATE INDEX purchase_returns_supplier_idx ON purchase_returns(supplier_id, created_at);
CREATE INDEX purchase_returns_status_idx   ON purchase_returns(status, sent_at);

-- +goose StatementBegin
CREATE TABLE purchase_return_settlements (
    id                 TEXT PRIMARY KEY NOT NULL,
    purchase_return_id TEXT NOT NULL REFERENCES purchase_returns(id),
    money_form         TEXT NOT NULL DEFAULT '',
    account_id         TEXT NULL REFERENCES financial_accounts(id),
    purchase_order_id  TEXT NULL REFERENCES purchase_orders(id),
    money_amount       INTEGER NOT NULL DEFAULT 0,
    replaced_value     INTEGER NOT NULL DEFAULT 0,
    loss_amount        INTEGER NOT NULL DEFAULT 0,
    settled_at         DATETIME NOT NULL,
    note               TEXT NOT NULL DEFAULT '',
    user_id            TEXT NOT NULL REFERENCES users(id),
    created_at         DATETIME NOT NULL DEFAULT (datetime('now'))
);
-- +goose StatementEnd
CREATE INDEX purchase_return_settlements_return_idx ON purchase_return_settlements(purchase_return_id);
CREATE INDEX purchase_return_settlements_po_idx     ON purchase_return_settlements(purchase_order_id) WHERE purchase_order_id IS NOT NULL;
INSERT INTO purchase_return_settlements (id, purchase_return_id, money_form, purchase_order_id,
        money_amount, settled_at, note, user_id, created_at)
    SELECT id, id, 'BILL', purchase_order_id, refund_amount, created_at, '', returned_by, created_at
      FROM purchase_returns WHERE is_legacy = 1;

-- +goose StatementBegin
CREATE TABLE purchase_return_items_new (
    id                       TEXT PRIMARY KEY NOT NULL,
    purchase_return_id       TEXT NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
    purchase_receipt_item_id TEXT NULL REFERENCES purchase_receipt_items(id),
    purchase_order_item_id   TEXT NULL REFERENCES purchase_order_items(id),
    product_id               TEXT NOT NULL REFERENCES products(id),
    batch_id                 TEXT NOT NULL REFERENCES batches(id),
    qty                      INTEGER NOT NULL CHECK (qty > 0),
    unit_cost_price          INTEGER NOT NULL DEFAULT 0,
    unit_name                TEXT    NOT NULL DEFAULT '',
    unit_factor              INTEGER NOT NULL DEFAULT 1,
    reason                   TEXT    NOT NULL DEFAULT '',
    note                     TEXT    NOT NULL DEFAULT '',
    value                    INTEGER NOT NULL DEFAULT 0,
    settlement_id            TEXT NULL REFERENCES purchase_return_settlements(id),
    settle_kind              TEXT    NOT NULL DEFAULT '',
    settled_amount           INTEGER NOT NULL DEFAULT 0,
    loss_amount              INTEGER NOT NULL DEFAULT 0,
    replacement_product_id   TEXT NULL REFERENCES products(id),
    replacement_batch_id     TEXT NULL REFERENCES batches(id),
    replacement_qty          INTEGER NOT NULL DEFAULT 0
);
-- +goose StatementEnd
INSERT INTO purchase_return_items_new (id, purchase_return_id, purchase_receipt_item_id, purchase_order_item_id,
        product_id, batch_id, qty, unit_cost_price, unit_name, unit_factor,
        reason, value, settlement_id, settle_kind, settled_amount)
    SELECT i.id, i.purchase_return_id, i.purchase_receipt_item_id, i.purchase_order_item_id,
        i.product_id, i.batch_id, i.qty, i.unit_cost_price, i.unit_name, i.unit_factor,
        (SELECT r.reason FROM purchase_returns r WHERE r.id = i.purchase_return_id),
        i.qty * i.unit_cost_price, i.purchase_return_id, 'MONEY', i.qty * i.unit_cost_price
      FROM purchase_return_items i;
DROP TABLE purchase_return_items;
ALTER TABLE purchase_return_items_new RENAME TO purchase_return_items;
CREATE INDEX purchase_return_items_return_idx       ON purchase_return_items(purchase_return_id);
CREATE INDEX purchase_return_items_receipt_item_idx ON purchase_return_items(purchase_receipt_item_id);
CREATE INDEX purchase_return_items_batch_idx        ON purchase_return_items(batch_id);
PRAGMA foreign_keys=ON;

-- A line credited at the lot's pack price: keep the line values summing to
-- what the order was credited (the difference sits on the return's first line).
UPDATE purchase_return_items
   SET value = value + (SELECT r.refund_amount FROM purchase_returns r WHERE r.id = purchase_return_items.purchase_return_id)
                     - (SELECT COALESCE(SUM(x.qty * x.unit_cost_price), 0) FROM purchase_return_items x
                         WHERE x.purchase_return_id = purchase_return_items.purchase_return_id),
       settled_amount = settled_amount + (SELECT r.refund_amount FROM purchase_returns r WHERE r.id = purchase_return_items.purchase_return_id)
                     - (SELECT COALESCE(SUM(x.qty * x.unit_cost_price), 0) FROM purchase_return_items x
                         WHERE x.purchase_return_id = purchase_return_items.purchase_return_id)
 WHERE id = (SELECT MIN(x.id) FROM purchase_return_items x WHERE x.purchase_return_id = purchase_return_items.purchase_return_id);

ALTER TABLE stock_movements ADD COLUMN purchase_return_item_id TEXT NULL REFERENCES purchase_return_items(id);
CREATE INDEX stock_movements_return_item_idx ON stock_movements(purchase_return_item_id) WHERE purchase_return_item_id IS NOT NULL;

-- +goose StatementBegin
CREATE TABLE supplier_refunds (
    id                            TEXT PRIMARY KEY NOT NULL,
    supplier_id                   TEXT NOT NULL REFERENCES suppliers(id),
    source                        TEXT NOT NULL,
    amount                        INTEGER NOT NULL CHECK (amount > 0),
    account_id                    TEXT NOT NULL REFERENCES financial_accounts(id),
    purchase_return_settlement_id TEXT NULL REFERENCES purchase_return_settlements(id),
    received_at                   DATETIME NOT NULL,
    note                          TEXT NOT NULL DEFAULT '',
    user_id                       TEXT NOT NULL REFERENCES users(id),
    created_at                    DATETIME NOT NULL DEFAULT (datetime('now'))
);
-- +goose StatementEnd
CREATE INDEX supplier_refunds_supplier_idx ON supplier_refunds(supplier_id, received_at);

-- +goose StatementBegin
CREATE TABLE supplier_credit_entries (
    id                            TEXT PRIMARY KEY NOT NULL,
    supplier_id                   TEXT NOT NULL REFERENCES suppliers(id),
    seq                           INTEGER NOT NULL,
    kind                          TEXT NOT NULL,
    amount                        INTEGER NOT NULL CHECK (amount <> 0),
    balance_after                 INTEGER NOT NULL,
    occurred_at                   DATETIME NOT NULL,
    purchase_return_id            TEXT NULL REFERENCES purchase_returns(id),
    purchase_return_settlement_id TEXT NULL REFERENCES purchase_return_settlements(id),
    supplier_payment_id           TEXT NULL REFERENCES supplier_payments(id),
    supplier_refund_id            TEXT NULL REFERENCES supplier_refunds(id),
    purchase_order_id             TEXT NULL REFERENCES purchase_orders(id),
    note                          TEXT NOT NULL DEFAULT '',
    user_id                       TEXT NOT NULL REFERENCES users(id),
    created_at                    DATETIME NOT NULL DEFAULT (datetime('now')),
    UNIQUE (supplier_id, seq)
);
-- +goose StatementEnd
CREATE INDEX supplier_credit_entries_occurred_idx ON supplier_credit_entries(supplier_id, occurred_at);

ALTER TABLE supplier_payments ADD COLUMN credit_amount INTEGER NOT NULL DEFAULT 0;

ALTER TABLE financial_account_entries ADD COLUMN supplier_refund_id TEXT NULL REFERENCES supplier_refunds(id);
CREATE INDEX financial_account_entries_supplier_refund_idx ON financial_account_entries(supplier_refund_id) WHERE supplier_refund_id IS NOT NULL;

-- +goose Down
-- SQLite can't DROP a column that carries a REFERENCES clause, and rebuilding
-- stock_movements / financial_account_entries for a rollback is not worth the
-- risk: stock_movements.purchase_return_item_id and
-- financial_account_entries.supplier_refund_id stay (unused) after a Down.
PRAGMA foreign_keys=OFF;
DROP INDEX IF EXISTS financial_account_entries_supplier_refund_idx;
UPDATE financial_account_entries SET supplier_refund_id = NULL WHERE supplier_refund_id IS NOT NULL;
ALTER TABLE supplier_payments DROP COLUMN credit_amount;
DROP TABLE IF EXISTS supplier_credit_entries;
DROP TABLE IF EXISTS supplier_refunds;
DROP INDEX IF EXISTS stock_movements_return_item_idx;
UPDATE stock_movements SET purchase_return_item_id = NULL WHERE purchase_return_item_id IS NOT NULL;
-- +goose StatementBegin
CREATE TABLE purchase_return_items_old (
    id                       TEXT PRIMARY KEY NOT NULL,
    purchase_return_id       TEXT NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
    purchase_receipt_item_id TEXT NOT NULL REFERENCES purchase_receipt_items(id),
    purchase_order_item_id   TEXT NOT NULL REFERENCES purchase_order_items(id),
    product_id               TEXT NOT NULL REFERENCES products(id),
    batch_id                 TEXT NOT NULL REFERENCES batches(id),
    qty                      INTEGER NOT NULL CHECK (qty > 0),
    unit_cost_price          INTEGER NOT NULL DEFAULT 0,
    unit_name                TEXT    NOT NULL DEFAULT '',
    unit_factor              INTEGER NOT NULL DEFAULT 1
);
-- +goose StatementEnd
INSERT INTO purchase_return_items_old (id, purchase_return_id, purchase_receipt_item_id, purchase_order_item_id,
        product_id, batch_id, qty, unit_cost_price, unit_name, unit_factor)
    SELECT i.id, i.purchase_return_id, i.purchase_receipt_item_id, i.purchase_order_item_id,
        i.product_id, i.batch_id, i.qty, i.unit_cost_price, i.unit_name, i.unit_factor
      FROM purchase_return_items i JOIN purchase_returns r ON r.id = i.purchase_return_id
     WHERE r.is_legacy = 1;
DROP TABLE purchase_return_items;
ALTER TABLE purchase_return_items_old RENAME TO purchase_return_items;
CREATE INDEX purchase_return_items_return_idx       ON purchase_return_items(purchase_return_id);
CREATE INDEX purchase_return_items_receipt_item_idx ON purchase_return_items(purchase_receipt_item_id);
DROP TABLE IF EXISTS purchase_return_settlements;
-- +goose StatementBegin
CREATE TABLE purchase_returns_old (
    id                TEXT PRIMARY KEY NOT NULL,
    return_no         TEXT UNIQUE,
    purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id),
    warehouse_id      TEXT NOT NULL REFERENCES warehouses(id),
    returned_at       DATE NOT NULL DEFAULT CURRENT_DATE,
    returned_by       TEXT NOT NULL REFERENCES users(id),
    reason            TEXT    NOT NULL DEFAULT '',
    note              TEXT    NOT NULL DEFAULT '',
    refund_amount     INTEGER NOT NULL DEFAULT 0,
    created_at        DATETIME NOT NULL DEFAULT (datetime('now'))
);
-- +goose StatementEnd
INSERT INTO purchase_returns_old (id, return_no, purchase_order_id, warehouse_id, returned_at, returned_by,
        reason, note, refund_amount, created_at)
    SELECT id, return_no, purchase_order_id, warehouse_id, returned_at, returned_by, reason, note, refund_amount, created_at
      FROM purchase_returns WHERE is_legacy = 1;
DROP TABLE purchase_returns;
ALTER TABLE purchase_returns_old RENAME TO purchase_returns;
CREATE INDEX purchase_returns_po_idx ON purchase_returns(purchase_order_id);
PRAGMA foreign_keys=ON;
