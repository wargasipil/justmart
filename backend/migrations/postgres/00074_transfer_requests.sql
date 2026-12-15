-- +goose Up
-- Stock transfer REQUESTS (permintaan pindah stok, F3b). A request carries the
-- same lines as a transfer, but per PRODUCT: nothing moves while it waits.
--
-- status: REQUESTED -> APPROVED (transfer_id = the stock_transfers row the
-- approval made, lots picked FEFO at that moment) | REJECTED (reject_reason)
-- | CANCELLED (by the requester). No CHECK on status, like the finance kinds:
-- the service validates it, and a SQLite CHECK change is a table rebuild.
-- decided_by / decided_at = who approved, rejected or cancelled it, and when.
--
-- request_no is TRQ-YYYY-NNNN from its own per-year counter, so request numbers
-- never take a TRF number.
CREATE TABLE transfer_requests (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_no         TEXT NOT NULL UNIQUE,
  from_warehouse_id  UUID NOT NULL REFERENCES warehouses(id),
  to_warehouse_id    UUID NOT NULL REFERENCES warehouses(id),
  note               TEXT NOT NULL DEFAULT '',
  status             TEXT NOT NULL DEFAULT 'REQUESTED',
  requested_by       UUID NOT NULL REFERENCES users(id),
  decided_by         UUID NULL REFERENCES users(id),
  decided_at         TIMESTAMPTZ NULL,
  reject_reason      TEXT NOT NULL DEFAULT '',
  transfer_id        UUID NULL REFERENCES stock_transfers(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX transfer_requests_created_idx ON transfer_requests (created_at DESC, id DESC);
CREATE INDEX transfer_requests_status_idx  ON transfer_requests (status);
CREATE INDEX transfer_requests_from_idx    ON transfer_requests (from_warehouse_id);
CREATE INDEX transfer_requests_to_idx      ON transfer_requests (to_warehouse_id);

CREATE TABLE transfer_request_lines (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id  UUID NOT NULL REFERENCES transfer_requests(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products(id),
  qty         INTEGER NOT NULL CHECK (qty > 0),
  position    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (request_id, product_id)
);
CREATE INDEX transfer_request_lines_request_idx ON transfer_request_lines (request_id, position);

CREATE TABLE transfer_request_counters (
  year      INTEGER PRIMARY KEY,
  last_seq  INTEGER NOT NULL DEFAULT 0
);

-- +goose Down
DROP TABLE IF EXISTS transfer_request_counters;
DROP TABLE IF EXISTS transfer_request_lines;
DROP TABLE IF EXISTS transfer_requests;
