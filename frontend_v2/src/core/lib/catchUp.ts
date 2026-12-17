// CATCHING UP WITH THE FOLD (CLAUDE.md "Analytics — metric framework", the Dashboard bullet; copied from the old frontend lib/analytics/catchUp.ts). The report tables are folded from
// events a moment after a sale: tens of ms on SQLite, up to about a second on a busy Postgres. Every answer says how far
// the fold had got: its "as of", whole unix seconds, before which every sale is in the figures. A screen that must show
// what happened up to the moment it opened (the OWNER Dashboard's today tiles) reads again while its answer is short of
// that, a second apart, and gives up after a while: a fold that lags longer is a fault, and a screen must never poll for
// ever. Both moments are the browser's clock and the as-of the server's: one PC, or a LAN on time sync.

/** How soon an answer the fold has not caught up with is asked again. */
export const CATCH_UP_EVERY_MS = 1_000;

/** How long after the screen opened (or after the last sale made in this browser, if later) it keeps asking. */
export const CATCH_UP_FOR_MS = 15_000;

export interface CatchUp {
  /** When the screen opened, unix ms. */
  openedMs: number;
  /** When a sale was last completed or refunded in this browser, unix ms; 0 when none was. */
  saleMs: number;
}

/**
 * The as-of (unix seconds) an answer must reach to hold every sale made before the screen opened and every sale made
 * in this browser.
 *
 * As-of is whole seconds, the moments are not, so an as-of in the very second of a moment cannot tell whether a sale
 * made earlier in that second is in. For a sale made HERE (the till, then the Dashboard: what the owner watches) the
 * target is the next second, so such a sale is never missed. For the opening it is the opening's own second: the first
 * answer nearly always lands in that second, and asking it again on every opening would only catch a sale made on
 * another till in the same second, which the next opening shows anyway.
 */
export function foldTarget({ openedMs, saleMs }: CatchUp): number {
  const opened = Math.floor(openedMs / 1000);

  return saleMs > 0 ? Math.max(opened, Math.floor(saleMs / 1000) + 1) : opened;
}

/**
 * How soon to read again, given the answer's as-of: CATCH_UP_EVERY_MS while it is short of foldTarget; false once it
 * reaches it, when there is no answer yet (the query's own loading and retry cover that), and CATCH_UP_FOR_MS after the
 * later of the opening and the last sale made here.
 */
export function catchUpDelay(asOfUnix: number | undefined, c: CatchUp, nowMs: number): number | false {
  if (asOfUnix === undefined) return false;
  if (nowMs - Math.max(c.openedMs, c.saleMs) >= CATCH_UP_FOR_MS) return false;

  return asOfUnix < foldTarget(c) ? CATCH_UP_EVERY_MS : false;
}
