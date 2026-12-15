-- +goose Up
-- Mirror of postgres 00070_categories.sql (SQLite dialect). See that file for
-- the two-level rule and why prescription_only is descriptive only.
-- UUID->TEXT (PKs filled by the Go create-callback), TIMESTAMPTZ->DATETIME.
-- No table rebuild needed: `categories` is brand new, and products gains a
-- plain nullable column, which SQLite's ALTER TABLE ADD COLUMN supports.
CREATE TABLE categories (
    id                TEXT PRIMARY KEY NOT NULL,
    name              TEXT NOT NULL,
    parent_id         TEXT REFERENCES categories(id),
    note              TEXT NOT NULL DEFAULT '',
    prescription_only BOOLEAN NOT NULL DEFAULT 0,
    active            BOOLEAN NOT NULL DEFAULT 1,
    created_by        TEXT REFERENCES users(id),
    created_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at        DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX categories_sibling_name_active_idx
    ON categories (COALESCE(parent_id, ''), lower(name)) WHERE active = 1;
CREATE INDEX categories_parent_idx ON categories(parent_id) WHERE parent_id IS NOT NULL;

ALTER TABLE products ADD COLUMN category_id TEXT REFERENCES categories(id);
CREATE INDEX products_category_idx ON products(category_id) WHERE category_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS products_category_idx;
ALTER TABLE products DROP COLUMN category_id;
DROP TABLE IF EXISTS categories;
