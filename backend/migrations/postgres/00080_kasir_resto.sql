-- +goose Up
-- Kasir resto (card R5; mockup resto_kasir_1), restaurant only (the other
-- packs never write these; a type change leaves them dormant).
--
-- 1. The order type a counter order is taken as: DINE_IN (Makan di sini),
--    TAKEAWAY (Bawa pulang) or OJOL (picked up by a delivery rider). '' = not
--    a restaurant order (every sale of a pharmacy or shop, and every sale made
--    before this). The service checks the value, like the tender methods.
ALTER TABLE sales ADD COLUMN order_type TEXT NOT NULL DEFAULT '';

-- 2. How much of a line the kitchen has already been sent ("Kirim ke dapur" /
--    "Bayar & kirim ke dapur"): each send tickets qty - fired_qty and raises
--    fired_qty to qty, so dishes added later go out as a second ticket and
--    nothing is cooked twice. The kitchen screen (card R8) reads the tickets.
ALTER TABLE sale_items ADD COLUMN fired_qty INTEGER NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE sale_items DROP COLUMN fired_qty;
ALTER TABLE sales DROP COLUMN order_type;
