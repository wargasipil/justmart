-- +goose Up
-- Mirror of postgres 00074_transfer_requests.sql (SQLite dialect). See that
-- file for what every table and column means. New tables only.
CREATE TABLE transfer_requests (
    id                 TEXT PRIMARY KEY NOT NULL,
    request_no         TEXT NOT NULL UNIQUE,
    from_warehouse_id  TEXT NOT NULL REFERENCES warehouses(id),
    to_warehouse_id    TEXT NOT NULL REFERENCES warehouses(id),
    note               TEXT NOT NULL DEFAULT '',
    status             TEXT NOT NULL DEFAULT 'REQUESTED',
    requested_by       TEXT NOT NULL REFERENCES users(id),
    decided_by         TEXT NULL REFERENCES users(id),
    decided_at         DATETIME NULL,
    reject_reason      TEXT NOT NULL DEFAULT '',
    transfer_id        TEXT NULL REFERENCES stock_transfers(id),
    created_at         DATETIME NOT NULL DEFAULT (datetime('now')),
    updated_at         DATETIME NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX transfer_requests_created_idx ON transfer_requests (created_at DESC, id DESC);
CREATE INDEX transfer_requests_status_idx  ON transfer_requests (status);
CREATE INDEX transfer_requests_from_idx    ON transfer_requests (from_warehouse_id);
CREATE INDEX transfer_requests_to_idx      ON transfer_requests (to_warehouse_id);

CREATE TABLE transfer_request_lines (
    id          TEXT PRIMARY KEY NOT NULL,
    request_id  TEXT NOT NULL REFERENCES transfer_requests(id) ON DELETE CASCADE,
    product_id  TEXT NOT NULL REFERENCES products(id),
    qty         INTEGER NOT NULL CHECK (qty > 0),
    position    INTEGER NOT NULL DEFAULT 0,
    UNIQUE (request_id, product_id)
);
CREATE INDEX transfer_request_lines_request_idx ON transfer_request_lines (request_id, position);

CREATE TABLE transfer_request_counters (
    year      INTEGER PRIMARY KEY NOT NULL,
    last_seq  INTEGER NOT NULL DEFAULT 0
);

-- +goose Down
DROP TABLE IF EXISTS transfer_request_counters;
DROP TABLE IF EXISTS transfer_request_lines;
DROP TABLE IF EXISTS transfer_requests;
