-- +goose Up
-- The recipe engine (card R2). Same shape as postgres/00076_recipes.sql; read
-- that file for the why of each part.
CREATE TABLE product_recipe_items (
    id                   TEXT PRIMARY KEY,
    product_id           TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    component_product_id TEXT NOT NULL REFERENCES products(id),
    qty_base             INTEGER NOT NULL CHECK (qty_base > 0),
    sort_order           INTEGER NOT NULL DEFAULT 0,
    created_at           DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at           DATETIME NOT NULL DEFAULT (datetime('now')),
    CHECK (product_id <> component_product_id),
    UNIQUE (product_id, component_product_id)
);
CREATE INDEX product_recipe_items_component_idx ON product_recipe_items(component_product_id);

ALTER TABLE products ADD COLUMN min_stock INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN sold_out INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN sell_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN sell_from TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN sell_until TEXT NOT NULL DEFAULT '';
ALTER TABLE categories ADD COLUMN food_cost_target_bp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE batches ADD COLUMN is_deficit INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE batches DROP COLUMN is_deficit;
ALTER TABLE categories DROP COLUMN food_cost_target_bp;
ALTER TABLE products DROP COLUMN sell_until;
ALTER TABLE products DROP COLUMN sell_from;
ALTER TABLE products DROP COLUMN sell_days;
ALTER TABLE products DROP COLUMN sold_out;
ALTER TABLE products DROP COLUMN min_stock;
DROP TABLE IF EXISTS product_recipe_items;
