-- +goose Up
-- Meja: tables, open bills, split bills (card R7; mockups resto_meja_1 and
-- resto_split_1), restaurant only (the other packs never write these).
--
-- 1. Areas (Dalam, Teras, Lantai 2) and the tables in them, per WAREHOUSE:
--    one warehouse is one outlet (decision 13), so "the tables here" is the
--    same scoping question as "the stock here". A table is a card in a simple
--    grid (a drawn floor plan is a later card). A table or area that is taken
--    away is archived (active = false), so past sales keep their table, and
--    its name is free again: names are unique per outlet among LIVE rows.
CREATE TABLE table_areas (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  name         TEXT NOT NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX table_areas_name_key ON table_areas(warehouse_id, lower(name)) WHERE active;

CREATE TABLE dining_tables (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  area_id      UUID NOT NULL REFERENCES table_areas(id),
  name         TEXT NOT NULL,
  seats        INTEGER NOT NULL DEFAULT 0 CHECK (seats >= 0),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX dining_tables_name_key ON dining_tables(warehouse_id, lower(name)) WHERE active;
CREATE INDEX dining_tables_area_idx ON dining_tables(area_id);

-- 2. An open bill is a DRAFT sale on a table. No new state machine: DRAFT ->
--    COMPLETED already is "being eaten, then paid". A table may hold SEVERAL
--    bills (Pisah bill: Bill A, Bill B, ...); it is taken while any of its
--    bills is a DRAFT and free again when the last one is paid. table_id stays
--    on the paid sale (history: which table ate what). guest_count = covers,
--    bill_label = "A", "B" ..., waiter_user_id = who opened the table (the
--    Pelayan of the bill), bill_requested_at = "Minta bill".
ALTER TABLE sales ADD COLUMN table_id UUID REFERENCES dining_tables(id);
ALTER TABLE sales ADD COLUMN guest_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN bill_label TEXT NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN waiter_user_id UUID REFERENCES users(id);
ALTER TABLE sales ADD COLUMN bill_requested_at TIMESTAMPTZ;
CREATE INDEX sales_open_table_idx ON sales(table_id) WHERE status = 'DRAFT';

-- 3. Bagi rata (equal split): the bill is paid in split_parts parts, each on
--    its own and by any method. A paid part is a sale_tenders row on the
--    still-DRAFT bill (part_no 1..N); the last part completes the sale with
--    every part as its tenders. 0 = not split equally.
ALTER TABLE sales ADD COLUMN split_parts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale_tenders ADD COLUMN part_no INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE sale_tenders DROP COLUMN part_no;
ALTER TABLE sales DROP COLUMN split_parts;
DROP INDEX IF EXISTS sales_open_table_idx;
ALTER TABLE sales DROP COLUMN bill_requested_at;
ALTER TABLE sales DROP COLUMN waiter_user_id;
ALTER TABLE sales DROP COLUMN bill_label;
ALTER TABLE sales DROP COLUMN guest_count;
ALTER TABLE sales DROP COLUMN table_id;
DROP TABLE IF EXISTS dining_tables;
DROP TABLE IF EXISTS table_areas;
