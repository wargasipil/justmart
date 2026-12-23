-- +goose Up
-- The shop's receipt logo (card CF1). Same shape as
-- postgres/00084_receipt_logo.sql; read that file for the why.
CREATE TABLE receipt_logos (
  paper_dots INTEGER PRIMARY KEY NOT NULL CHECK (paper_dots IN (384, 576)),
  width      INTEGER NOT NULL CHECK (width > 0 AND width <= paper_dots),
  height     INTEGER NOT NULL CHECK (height > 0),
  bits       BLOB NOT NULL,
  updated_at DATETIME NOT NULL DEFAULT (datetime('now'))
);

-- +goose Down
DROP TABLE IF EXISTS receipt_logos;
DELETE FROM app_settings WHERE key = 'receipt_logo_enabled';
