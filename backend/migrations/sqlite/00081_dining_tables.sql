-- +goose Up
-- Meja (card R7). Same shape as postgres/00081_dining_tables.sql; read that
-- file for the why of each part.
CREATE TABLE table_areas (
    id           TEXT PRIMARY KEY NOT NULL,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    name         TEXT NOT NULL,
    sort_order   INTEGER NOT NULL DEFAULT 0,
    active       BOOLEAN NOT NULL DEFAULT 1,
    created_at   DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at   DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX table_areas_name_key ON table_areas (warehouse_id, lower(name)) WHERE active;

CREATE TABLE dining_tables (
    id           TEXT PRIMARY KEY NOT NULL,
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    area_id      TEXT NOT NULL REFERENCES table_areas(id),
    name         TEXT NOT NULL,
    seats        INTEGER NOT NULL DEFAULT 0 CHECK (seats >= 0),
    sort_order   INTEGER NOT NULL DEFAULT 0,
    active       BOOLEAN NOT NULL DEFAULT 1,
    created_at   DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at   DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX dining_tables_name_key ON dining_tables (warehouse_id, lower(name)) WHERE active;
CREATE INDEX dining_tables_area_idx ON dining_tables (area_id);

ALTER TABLE sales ADD COLUMN table_id TEXT NULL REFERENCES dining_tables(id);
ALTER TABLE sales ADD COLUMN guest_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN bill_label TEXT NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN waiter_user_id TEXT NULL REFERENCES users(id);
ALTER TABLE sales ADD COLUMN bill_requested_at DATETIME NULL;
CREATE INDEX sales_open_table_idx ON sales (table_id) WHERE status = 'DRAFT';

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
