-- +goose Up
-- Categories ("kategori") group the catalog for browsing: a GROUP (golongan,
-- parent_id NULL) and the SUB-CATEGORIES under it. Exactly two levels; the
-- service enforces that shape (a sub-category is never a parent, a group that
-- holds sub-categories cannot move under another group) since a CHECK cannot
-- look at another row.
--
-- prescription_only is DESCRIPTIVE ("medicines in it need a prescription"). It
-- never sets or overrides products.prescription_required, which is what POS
-- enforces per product.
CREATE TABLE categories (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL,
  parent_id         UUID REFERENCES categories(id),
  note              TEXT NOT NULL DEFAULT '',
  prescription_only BOOLEAN NOT NULL DEFAULT FALSE,
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_by        UUID REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- A name is unique (case-insensitively) among the ACTIVE siblings under one
-- parent, so "Lainnya" may exist under two groups and archiving frees a name.
CREATE UNIQUE INDEX categories_sibling_name_active_idx
  ON categories (COALESCE(parent_id::text, ''), lower(name)) WHERE active = TRUE;
CREATE INDEX categories_parent_idx ON categories(parent_id) WHERE parent_id IS NOT NULL;

-- The product link. NULL = not categorized, which is every product until
-- someone sets one: no default, no backfill.
ALTER TABLE products ADD COLUMN category_id UUID REFERENCES categories(id);
CREATE INDEX products_category_idx ON products(category_id) WHERE category_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS products_category_idx;
ALTER TABLE products DROP COLUMN IF EXISTS category_id;
DROP TABLE IF EXISTS categories;
