-- +goose Up
-- Document history ("Riwayat", card HS1, v2.1.0): one append-only log of what
-- people did on a document (a restock order, a sale, a supplier return),
-- written in the SAME transaction as the action. The actor's name and role
-- are a SNAPSHOT taken at that moment (users get renamed or deleted), so
-- actor_id has no foreign key. actor_id NULL = "Sistem" (an automatic step,
-- e.g. an order closing itself). detail is JSON (amounts, numbers, the draft
-- diff), never prose: the screen renders it in id or en. seq orders a
-- document's events (several can share one transaction's timestamp).
-- History starts at this update: nothing is rebuilt for older documents.
CREATE TABLE document_events (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    doc_type    TEXT NOT NULL,
    doc_id      UUID NOT NULL,
    seq         BIGINT NOT NULL DEFAULT 0,
    action      TEXT NOT NULL,
    actor_id    UUID NULL,
    actor_name  TEXT NOT NULL DEFAULT '',
    actor_role  TEXT NOT NULL DEFAULT '',
    detail      TEXT NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_document_events_doc ON document_events (doc_type, doc_id, seq);

-- Who refunded a sale (refunded_at alone never said who).
ALTER TABLE sales ADD COLUMN refunded_by UUID NULL REFERENCES users(id);

-- +goose Down
ALTER TABLE sales DROP COLUMN refunded_by;
DROP TABLE document_events;
