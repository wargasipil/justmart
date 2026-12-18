-- +goose NO TRANSACTION
-- Mirror of postgres 00075_restaurant_roles_product_kind.sql (restaurant pack,
-- card R1): the WAITER (Pelayan) and KITCHEN (Dapur) roles, and
-- products.product_kind (ITEM | INGREDIENT).
--
-- SQLite can't ALTER a CHECK constraint, so users is rebuilt
-- (create-copy-drop-rename) exactly as 00035 did for APOTEKER, with the column
-- set it has by now (00035's plus avatar_updated_at from 00050). PRAGMA
-- foreign_keys can't change inside a tx, hence NO TRANSACTION; it is OFF around
-- the drop/rename so the tables referencing users don't block it (row ids are
-- kept, so those references stay valid).
--
-- products.product_kind is an additive NOT NULL DEFAULT column: no rebuild,
-- and no CHECK (the service validates it, see the postgres file).

-- +goose Up
PRAGMA foreign_keys=OFF;
-- +goose StatementBegin
CREATE TABLE users_new (
    id                TEXT PRIMARY KEY NOT NULL,
    email             TEXT COLLATE NOCASE NOT NULL UNIQUE,
    name              TEXT NOT NULL DEFAULT '',
    password_hash     TEXT NOT NULL,
    role              TEXT NOT NULL CHECK (role IN ('OWNER','PHARMACIST','CASHIER','APOTEKER','WAITER','KITCHEN')),
    active            INTEGER NOT NULL DEFAULT 1,
    created_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    avatar_updated_at DATETIME
);
-- +goose StatementEnd
INSERT INTO users_new (id, email, name, password_hash, role, active, created_at, updated_at, avatar_updated_at)
    SELECT id, email, name, password_hash, role, active, created_at, updated_at, avatar_updated_at FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE INDEX users_role_idx ON users(role);
PRAGMA foreign_keys=ON;

ALTER TABLE products ADD COLUMN product_kind TEXT NOT NULL DEFAULT 'ITEM';
CREATE INDEX products_product_kind_idx ON products(product_kind);

-- +goose Down
DROP INDEX IF EXISTS products_product_kind_idx;
ALTER TABLE products DROP COLUMN product_kind;
PRAGMA foreign_keys=OFF;
-- +goose StatementBegin
CREATE TABLE users_old (
    id                TEXT PRIMARY KEY NOT NULL,
    email             TEXT COLLATE NOCASE NOT NULL UNIQUE,
    name              TEXT NOT NULL DEFAULT '',
    password_hash     TEXT NOT NULL,
    role              TEXT NOT NULL CHECK (role IN ('OWNER','PHARMACIST','CASHIER','APOTEKER')),
    active            INTEGER NOT NULL DEFAULT 1,
    created_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    avatar_updated_at DATETIME
);
-- +goose StatementEnd
INSERT INTO users_old (id, email, name, password_hash, role, active, created_at, updated_at, avatar_updated_at)
    SELECT id, email, name, password_hash, role, active, created_at, updated_at, avatar_updated_at FROM users;
DROP TABLE users;
ALTER TABLE users_old RENAME TO users;
CREATE INDEX users_role_idx ON users(role);
PRAGMA foreign_keys=ON;
