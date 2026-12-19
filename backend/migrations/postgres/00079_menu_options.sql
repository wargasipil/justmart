-- +goose Up
-- Menu options ("Pilihan", card R6; mockup resto_mod_1): what a guest picks
-- for a dish at the till. Read only in a restaurant (the other packs never
-- create them; a type change leaves them dormant, like the service charge).
--
-- 1. Option groups per dish: "Level pedas" (required, pick 1), "Tambahan"
--    (optional, up to 3). max_select 1 = pick one; required = at least one.
CREATE TABLE menu_option_groups (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id  UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    required    BOOLEAN NOT NULL DEFAULT false,
    max_select  INTEGER NOT NULL DEFAULT 1 CHECK (max_select >= 1),
    sort_order  INTEGER NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX menu_option_groups_product_idx ON menu_option_groups(product_id, sort_order);

-- 2. The options of a group: a price added to the dish (0 = free), sold out
--    by hand ("Habis", struck through at the till), picked by default.
CREATE TABLE menu_options (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id     UUID NOT NULL REFERENCES menu_option_groups(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    price_delta  BIGINT NOT NULL DEFAULT 0 CHECK (price_delta >= 0),
    sold_out     BOOLEAN NOT NULL DEFAULT false,
    is_default   BOOLEAN NOT NULL DEFAULT false,
    sort_order   INTEGER NOT NULL DEFAULT 0,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX menu_options_group_idx ON menu_options(group_id, sort_order);

-- 3. An option's own ingredients ("Telur ceplok" takes 1 egg), per ONE base
--    unit of the dish, in the component's base unit: drawn at CompleteSale
--    beside the dish's recipe (FEFO, deficit lots, same as a recipe line).
CREATE TABLE menu_option_ingredients (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    option_id            UUID NOT NULL REFERENCES menu_options(id) ON DELETE CASCADE,
    component_product_id UUID NOT NULL REFERENCES products(id),
    qty_base             BIGINT NOT NULL CHECK (qty_base > 0),
    sort_order           INTEGER NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT menu_option_ingredients_unique UNIQUE (option_id, component_product_id)
);
CREATE INDEX menu_option_ingredients_component_idx ON menu_option_ingredients(component_product_id);

-- 4. A sale line's picks and kitchen note. options_key (sorted option ids +
--    the note) tells two lines of one dish apart, so the same dish with other
--    options is a line of its own; options_price is the options' price per
--    selling unit, added to the line's unit price.
ALTER TABLE sale_items ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE sale_items ADD COLUMN options_key TEXT NOT NULL DEFAULT '';
ALTER TABLE sale_items ADD COLUMN options_price BIGINT NOT NULL DEFAULT 0;

-- 5. The options on a sale line, as sold (names and prices frozen; the option
--    may later change or go). option_id finds the option's ingredients.
CREATE TABLE sale_item_options (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_item_id  UUID NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
    option_id     UUID REFERENCES menu_options(id) ON DELETE SET NULL,
    group_name    TEXT NOT NULL DEFAULT '',
    name          TEXT NOT NULL,
    price_delta   BIGINT NOT NULL DEFAULT 0,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sale_item_options_item_idx ON sale_item_options(sale_item_id);

-- +goose Down
DROP TABLE IF EXISTS sale_item_options;
ALTER TABLE sale_items DROP COLUMN IF EXISTS options_price;
ALTER TABLE sale_items DROP COLUMN IF EXISTS options_key;
ALTER TABLE sale_items DROP COLUMN IF EXISTS note;
DROP TABLE IF EXISTS menu_option_ingredients;
DROP TABLE IF EXISTS menu_options;
DROP TABLE IF EXISTS menu_option_groups;
