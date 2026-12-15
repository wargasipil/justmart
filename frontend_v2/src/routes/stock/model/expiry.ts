import { addDays, compareYmd, fromIsoDate, todayOf, type Ymd } from "@wargasipil/san-ui-kit";

// How close a lot is to its expiry, and the Batch page's quick chips as the
// server's expiry ranges (ListBatches date_field "expiry", from/to unix,
// to exclusive). Same thresholds as the kit's stock example: red within a
// month (30 days), amber within three months (90 days).

export const MONTH_DAYS = 30;
export const SOON_DAYS = 90;

// Lots with no expiry carry a far-future placeholder date (ExpirySource NONE).
export type ExpiryLevel = "expired" | "month" | "soon" | "ok" | "none";

export function expiryLevel(expiryIso: string, noExpiry: boolean, today: Ymd = todayOf()): ExpiryLevel {
  const d = expiryIso ? fromIsoDate(expiryIso.slice(0, 10)) : null;
  if (noExpiry || !d) return "none";
  if (compareYmd(d, today) < 0) return "expired";
  if (compareYmd(d, addDays(today, MONTH_DAYS)) <= 0) return "month";
  if (compareYmd(d, addDays(today, SOON_DAYS)) <= 0) return "soon";
  return "ok";
}

// monthsLeft is the whole months before the expiry (at least 1): "2 bln".
export function monthsLeft(expiryIso: string, today: Ymd = todayOf()): number {
  const e = fromIsoDate(expiryIso.slice(0, 10));
  if (!e) return 1;
  const months = (e.year - today.year) * 12 + e.month - today.month - (today.day > e.day ? 1 : 0);
  return Math.max(1, months);
}

// "Perlu tindakan" = expired OR within a month: the lots someone must act on
// now (dispose of, return, sell first).
export const needsAction = (level: ExpiryLevel) => level === "expired" || level === "month";

export type Quick = "action" | "expired" | "month" | "soon" | "all";
export const quicks: readonly Quick[] = ["action", "expired", "month", "soon", "all"];

// dayUnix is a calendar day as the server stores an expiry date (UTC midnight).
export const dayUnix = (d: Ymd) => Date.UTC(d.year, d.month - 1, d.day) / 1000;

export interface ExpiryRange {
  fromUnix: bigint;
  toUnix: bigint;
}

// quickRange is a chip as a request range on the expiry date; 0 = open end.
// Built so the chips agree with expiryLevel: expired = before today; month =
// today..today+30; soon = today+31..today+90; action = expired + month.
export function quickRange(q: Quick, today: Ymd = todayOf()): ExpiryRange {
  const at = (n: number) => BigInt(dayUnix(addDays(today, n)));
  switch (q) {
    case "expired":
      return { fromUnix: 0n, toUnix: at(0) };
    case "month":
      return { fromUnix: at(0), toUnix: at(MONTH_DAYS + 1) };
    case "soon":
      return { fromUnix: at(MONTH_DAYS + 1), toUnix: at(SOON_DAYS + 1) };
    case "action":
      return { fromUnix: 0n, toUnix: at(MONTH_DAYS + 1) };
    default:
      return { fromUnix: 0n, toUnix: 0n };
  }
}

// inQuick tells whether a lot's level falls in a chip (the same rule as the
// ranges, used to keep a row on screen right after it changes).
export function inQuick(level: ExpiryLevel, q: Quick): boolean {
  if (q === "all") return true;
  if (q === "action") return needsAction(level);
  return level === q;
}
