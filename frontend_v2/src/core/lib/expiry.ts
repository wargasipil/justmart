import { ExpirySource } from "@gen/inventory_iface/v1/batch_pb";

// Goods that do not expire are stored on the server with the placeholder
// expiry 2099-12-31 (backend common.NoExpiryDate) and expiry_source NONE. The
// placeholder is never shown as a date: a lot "does not expire" when its
// source says NONE, or when its date is the placeholder itself (lots typed in
// as 31/12/2099, and messages that carry only the date: stocktake lines,
// purchase return lines, stock movements).
export const NO_EXPIRY_DAY = "2099-12-31";

export const isNoExpiryDay = (iso: string): boolean => iso.slice(0, 10) === NO_EXPIRY_DAY;

// hasNoExpiry: a lot (or any message with its expiry and, maybe, its source).
export const hasNoExpiry = (lot: { expiryDate: string; expirySource?: ExpirySource }): boolean =>
  lot.expirySource === ExpirySource.NONE || isNoExpiryDay(lot.expiryDate);

// shownExpiry: the lot's expiry as a day to print, "" when it has none (no
// date, or the placeholder).
export const shownExpiry = (iso: string): string => (!iso || isNoExpiryDay(iso) ? "" : iso.slice(0, 10));
