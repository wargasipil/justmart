-- +goose Up
-- The recipe engine (card R2; core, decision 14): what a product is made of.
--
-- 1. Recipe lines. A product (a restaurant's menu item; later a retail
--    bundle) lists the products it consumes per ONE base unit sold, each in
--    the component's BASE unit (the recipe unit: g, ml, butir, pcs). Exactly
--    one level deep: a component never has a recipe of its own (the service
--    refuses it), so CompleteSale explodes a line once and needs no cycle
--    check. A prep item (setengah jadi, "Ayam suwir (olahan)") is simply an
--    ingredient whose stock comes from the kitchen.
CREATE TABLE product_recipe_items (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id           UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    component_product_id UUID NOT NULL REFERENCES products(id),
    qty_base             BIGINT NOT NULL CHECK (qty_base > 0),
    sort_order           INTEGER NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT product_recipe_items_distinct CHECK (product_id <> component_product_id),
    CONSTRAINT product_recipe_items_unique UNIQUE (product_id, component_product_id)
);
CREATE INDEX product_recipe_items_component_idx ON product_recipe_items(component_product_id);

-- 2. Per-product stock minimum (base units; 0 = none): "Stok minimum" on the
--    Bahan baku list. Generic: any product may carry one.
ALTER TABLE products ADD COLUMN min_stock BIGINT NOT NULL DEFAULT 0;

-- 3. Availability of a product at the till (Ketersediaan): sold out by hand,
--    and on which days / between which local hours it is sold. sell_days is a
--    bitmask, bit 0 = Monday .. bit 6 = Sunday, 0 = every day; sell_from /
--    sell_until are "HH:MM" shop-local, "" = all day.
ALTER TABLE products ADD COLUMN sold_out BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN sell_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN sell_from TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN sell_until TEXT NOT NULL DEFAULT '';

-- 4. Food cost target per category, basis points of the selling price
--    (3500 = 35%; 0 = none). A sub-category without one uses its group's.
ALTER TABLE categories ADD COLUMN food_cost_target_bp INTEGER NOT NULL DEFAULT 0;

-- 5. A deficit lot (decision 2): an ingredient a recipe needed but the books
--    did not have is still sold; the shortfall is drawn from this lot, which
--    goes minus until the next delivery settles it.
ALTER TABLE batches ADD COLUMN is_deficit BOOLEAN NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE batches DROP COLUMN IF EXISTS is_deficit;
ALTER TABLE categories DROP COLUMN IF EXISTS food_cost_target_bp;
ALTER TABLE products DROP COLUMN IF EXISTS sell_until;
ALTER TABLE products DROP COLUMN IF EXISTS sell_from;
ALTER TABLE products DROP COLUMN IF EXISTS sell_days;
ALTER TABLE products DROP COLUMN IF EXISTS sold_out;
ALTER TABLE products DROP COLUMN IF EXISTS min_stock;
DROP TABLE IF EXISTS product_recipe_items;
