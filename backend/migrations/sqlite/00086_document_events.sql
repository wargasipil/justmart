-- +goose Up
-- Document history ("Riwayat", card HS1). Same shape as
-- postgres/00086_document_events.sql; read that file for the why.
CREATE TABLE document_events (
    id          TEXT PRIMARY KEY NOT NULL,
    doc_type    TEXT NOT NULL,
    doc_id      TEXT NOT NULL,
    seq         INTEGER NOT NULL DEFAULT 0,
    action      TEXT NOT NULL,
    actor_id    TEXT NULL,
    actor_name  TEXT NOT NULL DEFAULT '',
    actor_role  TEXT NOT NULL DEFAULT '',
    detail      TEXT NOT NULL DEFAULT '{}',
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_document_events_doc ON document_events (doc_type, doc_id, seq);

-- No REFERENCES here: SQLite cannot DROP a column that carries one (Down).
ALTER TABLE sales ADD COLUMN refunded_by TEXT NULL;

-- +goose Down
ALTER TABLE sales DROP COLUMN refunded_by;
DROP TABLE document_events;
