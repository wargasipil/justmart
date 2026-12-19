-- +goose Up
-- Menu options (card R6). Same shape as postgres/00079_menu_options.sql; read
-- that file for the why of each part.
CREATE TABLE menu_option_groups (
    id          TEXT PRIMARY KEY,
    product_id  TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    required    INTEGER NOT NULL DEFAULT 0,
    max_select  INTEGER NOT NULL DEFAULT 1 CHECK (max_select >= 1),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at  DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX menu_option_groups_product_idx ON menu_option_groups(product_id, sort_order);

CREATE TABLE menu_options (
    id           TEXT PRIMARY KEY,
    group_id     TEXT NOT NULL REFERENCES menu_option_groups(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    price_delta  INTEGER NOT NULL DEFAULT 0 CHECK (price_delta >= 0),
    sold_out     INTEGER NOT NULL DEFAULT 0,
    is_default   INTEGER NOT NULL DEFAULT 0,
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at   DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX menu_options_group_idx ON menu_options(group_id, sort_order);

CREATE TABLE menu_option_ingredients (
    id                   TEXT PRIMARY KEY,
    option_id            TEXT NOT NULL REFERENCES menu_options(id) ON DELETE CASCADE,
    component_product_id TEXT NOT NULL REFERENCES products(id),
    qty_base             INTEGER NOT NULL CHECK (qty_base > 0),
    sort_order           INTEGER NOT NULL DEFAULT 0,
    created_at           DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at           DATETIME NOT NULL DEFAULT (datetime('now')),
    UNIQUE (option_id, component_product_id)
);
CREATE INDEX menu_option_ingredients_component_idx ON menu_option_ingredients(component_product_id);

ALTER TABLE sale_items ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE sale_items ADD COLUMN options_key TEXT NOT NULL DEFAULT '';
ALTER TABLE sale_items ADD COLUMN options_price INTEGER NOT NULL DEFAULT 0;

CREATE TABLE sale_item_options (
    id            TEXT PRIMARY KEY,
    sale_item_id  TEXT NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
    option_id     TEXT REFERENCES menu_options(id) ON DELETE SET NULL,
    group_name    TEXT NOT NULL DEFAULT '',
    name          TEXT NOT NULL,
    price_delta   INTEGER NOT NULL DEFAULT 0,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX sale_item_options_item_idx ON sale_item_options(sale_item_id);

-- +goose Down
DROP TABLE IF EXISTS sale_item_options;
ALTER TABLE sale_items DROP COLUMN options_price;
ALTER TABLE sale_items DROP COLUMN options_key;
ALTER TABLE sale_items DROP COLUMN note;
DROP TABLE IF EXISTS menu_option_ingredients;
DROP TABLE IF EXISTS menu_options;
DROP TABLE IF EXISTS menu_option_groups;
