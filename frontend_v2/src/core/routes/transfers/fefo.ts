// FEFO batch allocation for "Pindahkan stok", done in the browser: the backend's
// CreateTransfer takes explicit (batch, qty) lines, so the form picks the lots
// itself from the SOURCE warehouse's in-stock lots (BatchService.ListBatches with
// only_in_stock, sent with X-Warehouse-Id = the source).
//
// Rules (decided here, tested in fefo.test.ts @TRANSFER-1..4):
//  - First expiry, first out: the lot that expires first leaves first; the same
//    day goes by batch number, then id, so the pick is stable.
//  - Expired lots (expiry before today, shop-local) are NEVER moved: an expired
//    lot belongs in a write-off, not on another shelf. They do not count toward
//    what can be moved, and the form says how much is held back.
//  - A lot expiring today is still usable (same rule as the warehouse figures:
//    "a lot expiring today is expiring, not expired").
//  - Goods that do not expire store 2099-12-31 on the server, so they sort last
//    naturally.
//  - Asking for more than the usable lots hold picks what there is and reports
//    the rest as `short`; the form refuses such a line before it gets here.

export interface Lot {
  id: string;
  batchNumber: string;
  // YYYY-MM-DD (the server's day key); "" = unknown, treated as no expiry.
  expiry: string;
  // on-hand in the source warehouse, base units.
  qty: number;
}

export interface Pick {
  lotId: string;
  batchNumber: string;
  expiry: string;
  qty: number;
}

// todayIso is the shop-local day as YYYY-MM-DD (the browser's clock).
export function todayIso(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const dayOf = (expiry: string) => expiry.slice(0, 10);

export function isExpired(lot: Pick | Lot, today: string): boolean {
  const d = dayOf(lot.expiry);
  return d !== "" && d < today;
}

// usableLots are the lots a transfer may take, in FEFO order.
export function usableLots(lots: readonly Lot[], today: string): Lot[] {
  return lots
    .filter((l) => l.qty > 0 && !isExpired(l, today))
    .sort((a, b) => {
      const da = dayOf(a.expiry) || "9999-12-31";
      const db = dayOf(b.expiry) || "9999-12-31";
      return da.localeCompare(db) || a.batchNumber.localeCompare(b.batchNumber) || a.id.localeCompare(b.id);
    });
}

// movable is how much of a product can be moved out of the source.
export const movable = (lots: readonly Lot[], today: string) => usableLots(lots, today).reduce((s, l) => s + l.qty, 0);

// heldBack is the expired stock the form will not move.
export const heldBack = (lots: readonly Lot[], today: string) =>
  lots.filter((l) => l.qty > 0 && isExpired(l, today)).reduce((s, l) => s + l.qty, 0);

export function allocateFefo(lots: readonly Lot[], qty: number, today: string): { picks: Pick[]; short: number } {
  const picks: Pick[] = [];
  let left = Math.max(0, Math.floor(qty));
  for (const l of usableLots(lots, today)) {
    if (left === 0) break;
    const take = Math.min(left, l.qty);
    picks.push({ lotId: l.id, batchNumber: l.batchNumber, expiry: dayOf(l.expiry), qty: take });
    left -= take;
  }
  return { picks, short: left };
}
