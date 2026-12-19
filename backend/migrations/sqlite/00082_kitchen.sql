-- +goose Up
-- Dapur (card R8). Same shape as postgres/00082_kitchen.sql; read that file
-- for the why of each part.
CREATE TABLE kitchen_stations (
    id                TEXT PRIMARY KEY NOT NULL,
    warehouse_id      TEXT NOT NULL REFERENCES warehouses(id),
    name              TEXT NOT NULL,
    sort_order        INTEGER NOT NULL DEFAULT 0,
    printer_kind      TEXT NOT NULL DEFAULT '',
    printer_device_id TEXT NOT NULL DEFAULT '',
    printer_name      TEXT NOT NULL DEFAULT '',
    printer_address   TEXT NOT NULL DEFAULT '',
    show_on_screen    BOOLEAN NOT NULL DEFAULT 1,
    active            BOOLEAN NOT NULL DEFAULT 1,
    created_at        DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at        DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX kitchen_stations_name_key ON kitchen_stations (warehouse_id, lower(name)) WHERE active;

CREATE TABLE kitchen_station_categories (
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    category_id  TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    station_id   TEXT NOT NULL REFERENCES kitchen_stations(id) ON DELETE CASCADE,
    PRIMARY KEY (warehouse_id, category_id)
);
CREATE TABLE kitchen_station_products (
    warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
    product_id   TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    station_id   TEXT NOT NULL REFERENCES kitchen_stations(id) ON DELETE CASCADE,
    PRIMARY KEY (warehouse_id, product_id)
);

CREATE TABLE kitchen_tickets (
    id              TEXT PRIMARY KEY NOT NULL,
    warehouse_id    TEXT NOT NULL REFERENCES warehouses(id),
    sale_id         TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    station_id      TEXT NULL REFERENCES kitchen_stations(id),
    station_name    TEXT NOT NULL DEFAULT '',
    kind            TEXT NOT NULL DEFAULT 'ORDER',
    round           INTEGER NOT NULL DEFAULT 1,
    queue_no        INTEGER NOT NULL DEFAULT 0,
    order_name      TEXT NOT NULL DEFAULT '',
    order_type      TEXT NOT NULL DEFAULT '',
    table_name      TEXT NOT NULL DEFAULT '',
    waiter_name     TEXT NOT NULL DEFAULT '',
    actor_user_id   TEXT NULL REFERENCES users(id),
    actor_name      TEXT NOT NULL DEFAULT '',
    reason          TEXT NOT NULL DEFAULT '',
    on_screen       BOOLEAN NOT NULL DEFAULT 1,
    status          TEXT NOT NULL DEFAULT 'OPEN',
    done_at         DATETIME NULL,
    done_by_user_id TEXT NULL REFERENCES users(id),
    print_state     TEXT NOT NULL DEFAULT 'NONE',
    print_error     TEXT NOT NULL DEFAULT '',
    printed_at      DATETIME NULL,
    print_count     INTEGER NOT NULL DEFAULT 0,
    created_at      DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at      DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX kitchen_tickets_open_idx ON kitchen_tickets (warehouse_id, status, created_at);
CREATE INDEX kitchen_tickets_sale_idx ON kitchen_tickets (sale_id);
CREATE INDEX kitchen_tickets_print_idx ON kitchen_tickets (print_state) WHERE print_state = 'PENDING';

CREATE TABLE kitchen_ticket_lines (
    id           TEXT PRIMARY KEY NOT NULL,
    ticket_id    TEXT NOT NULL REFERENCES kitchen_tickets(id) ON DELETE CASCADE,
    sale_item_id TEXT NULL,
    product_id   TEXT NULL,
    product_name TEXT NOT NULL DEFAULT '',
    qty          INTEGER NOT NULL DEFAULT 0,
    unit_name    TEXT NOT NULL DEFAULT '',
    options      TEXT NOT NULL DEFAULT '',
    note         TEXT NOT NULL DEFAULT '',
    struck       BOOLEAN NOT NULL DEFAULT 0,
    amount       INTEGER NOT NULL DEFAULT 0,
    cooked       BOOLEAN NOT NULL DEFAULT 0,
    sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX kitchen_ticket_lines_ticket_idx ON kitchen_ticket_lines (ticket_id);

ALTER TABLE sales ADD COLUMN served_at DATETIME NULL;

-- +goose Down
ALTER TABLE sales DROP COLUMN served_at;
DROP TABLE IF EXISTS kitchen_ticket_lines;
DROP TABLE IF EXISTS kitchen_tickets;
DROP TABLE IF EXISTS kitchen_station_products;
DROP TABLE IF EXISTS kitchen_station_categories;
DROP TABLE IF EXISTS kitchen_stations;
