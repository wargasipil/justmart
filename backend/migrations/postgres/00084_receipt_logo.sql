-- +goose Up
-- The shop's receipt logo (card CF1): one logo for every branch, printed
-- centred above the receipt header with ESC/POS raster GS v 0.
--
-- The upload is converted ONCE on the server into a 1-bit image per paper
-- width (paper_dots: 384 = 58 mm, 576 = 80 mm), and that is what is stored:
-- the Pengaturan preview and every printed receipt read the same bits, and a
-- backup / restore carries them with the rest of the data. The original file
-- is not kept.
--
-- bits: (width + 7) / 8 bytes per row, row-major, most significant bit = the
-- leftmost dot, 1 = black. Whether the logo prints is the app_settings key
-- receipt_logo_enabled (absent = on).
CREATE TABLE receipt_logos (
  paper_dots INTEGER PRIMARY KEY CHECK (paper_dots IN (384, 576)),
  width      INTEGER NOT NULL CHECK (width > 0 AND width <= paper_dots),
  height     INTEGER NOT NULL CHECK (height > 0),
  bits       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE IF EXISTS receipt_logos;
DELETE FROM app_settings WHERE key = 'receipt_logo_enabled';
