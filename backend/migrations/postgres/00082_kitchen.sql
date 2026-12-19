-- +goose Up
-- Dapur: kitchen stations, kitchen tickets and the kitchen screen (card R8;
-- mockups resto_kitchen_1 + resto_settings_1), restaurant only (the other
-- packs never write these).
--
-- 1. Stations (Dapur, Bar) per WAREHOUSE (one warehouse = one outlet,
--    decision 13). A station has an optional ticket printer:
--      printer_kind ''       = no printer (the kitchen screen only)
--                   RECEIPT  = the shop's receipt printer (Pencetakan)
--                   DEVICE   = a printer on a print connector (device id +
--                              printer name), or by name on this PC (usb mode)
--                   LAN      = a network printer, raw TCP host:port
--    and shows on the kitchen screen (show_on_screen, "Layar dapur"). Deleting
--    archives (active = false) so old tickets keep their station.
CREATE TABLE kitchen_stations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id      UUID NOT NULL REFERENCES warehouses(id),
  name              TEXT NOT NULL,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  printer_kind      TEXT NOT NULL DEFAULT '',
  printer_device_id TEXT NOT NULL DEFAULT '',
  printer_name      TEXT NOT NULL DEFAULT '',
  printer_address   TEXT NOT NULL DEFAULT '',
  show_on_screen    BOOLEAN NOT NULL DEFAULT TRUE,
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX kitchen_stations_name_key ON kitchen_stations(warehouse_id, lower(name)) WHERE active;

-- 2. Routing: every menu CATEGORY goes to one station of an outlet; a dish may
--    override its category (kitchen_station_products). A dish in no routed
--    category goes to the outlet's first station.
CREATE TABLE kitchen_station_categories (
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  category_id  UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  station_id   UUID NOT NULL REFERENCES kitchen_stations(id) ON DELETE CASCADE,
  PRIMARY KEY (warehouse_id, category_id)
);
CREATE TABLE kitchen_station_products (
  warehouse_id UUID NOT NULL REFERENCES warehouses(id),
  product_id   UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  station_id   UUID NOT NULL REFERENCES kitchen_stations(id) ON DELETE CASCADE,
  PRIMARY KEY (warehouse_id, product_id)
);

-- 3. Tickets: one per station per send (kind ORDER, "Ronde" = the order's
--    send number), plus a BATAL ticket (kind VOID) when a dish the kitchen
--    already had is taken off, by anyone. VOID tickets are the void log
--    ("Batal setelah ke dapur"), visible to every role. The order's words are
--    FROZEN on the ticket (table, queue number, waiter, dish names, options),
--    so a ticket never changes after the menu or the bill does.
--    status OPEN -> DONE ("Selesai" on the kitchen screen; a BATAL ticket is
--    closed by "Oke"). on_screen = the station shows on the kitchen screen
--    (a print-only station's tickets never hold an order "Di dapur"). print_state: NONE (no printer, or printing off) |
--    PENDING | PRINTING | PRINTED | FAILED (print_error says why).
CREATE TABLE kitchen_tickets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id    UUID NOT NULL REFERENCES warehouses(id),
  sale_id         UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  station_id      UUID NULL REFERENCES kitchen_stations(id),
  station_name    TEXT NOT NULL DEFAULT '',
  kind            TEXT NOT NULL DEFAULT 'ORDER',
  round           INTEGER NOT NULL DEFAULT 1,
  queue_no        INTEGER NOT NULL DEFAULT 0,
  order_name      TEXT NOT NULL DEFAULT '',
  order_type      TEXT NOT NULL DEFAULT '',
  table_name      TEXT NOT NULL DEFAULT '',
  waiter_name     TEXT NOT NULL DEFAULT '',
  actor_user_id   UUID NULL REFERENCES users(id),
  actor_name      TEXT NOT NULL DEFAULT '',
  reason          TEXT NOT NULL DEFAULT '',
  on_screen       BOOLEAN NOT NULL DEFAULT TRUE,
  status          TEXT NOT NULL DEFAULT 'OPEN',
  done_at         TIMESTAMPTZ NULL,
  done_by_user_id UUID NULL REFERENCES users(id),
  print_state     TEXT NOT NULL DEFAULT 'NONE',
  print_error     TEXT NOT NULL DEFAULT '',
  printed_at      TIMESTAMPTZ NULL,
  print_count     INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX kitchen_tickets_open_idx ON kitchen_tickets(warehouse_id, status, created_at);
CREATE INDEX kitchen_tickets_sale_idx ON kitchen_tickets(sale_id);
CREATE INDEX kitchen_tickets_print_idx ON kitchen_tickets(print_state) WHERE print_state = 'PENDING';

-- sale_item_id has no FK: a BATAL ticket outlives the line it cancels. On a
-- BATAL line, amount = what the cancelled portions were worth on the bill
-- ("Nilai batal") and cooked = the kitchen had already finished the ticket
-- that carried the dish ("sudah dimasak" in the void log).
CREATE TABLE kitchen_ticket_lines (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id    UUID NOT NULL REFERENCES kitchen_tickets(id) ON DELETE CASCADE,
  sale_item_id UUID NULL,
  product_id   UUID NULL,
  product_name TEXT NOT NULL DEFAULT '',
  qty          INTEGER NOT NULL DEFAULT 0,
  unit_name    TEXT NOT NULL DEFAULT '',
  options      TEXT NOT NULL DEFAULT '',
  note         TEXT NOT NULL DEFAULT '',
  struck       BOOLEAN NOT NULL DEFAULT FALSE,
  amount       BIGINT NOT NULL DEFAULT 0,
  cooked       BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX kitchen_ticket_lines_ticket_idx ON kitchen_ticket_lines(ticket_id);

-- 4. "Diantar": when the order was handed to the guest (the waiter's "Antar"
--    on a Siap order). Di dapur / Siap / Diantar are read from the tickets and
--    this, never stored as a state.
ALTER TABLE sales ADD COLUMN served_at TIMESTAMPTZ NULL;

-- +goose Down
ALTER TABLE sales DROP COLUMN served_at;
DROP TABLE IF EXISTS kitchen_ticket_lines;
DROP TABLE IF EXISTS kitchen_tickets;
DROP TABLE IF EXISTS kitchen_station_products;
DROP TABLE IF EXISTS kitchen_station_categories;
DROP TABLE IF EXISTS kitchen_stations;
