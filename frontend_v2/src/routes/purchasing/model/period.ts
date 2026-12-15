// The list's period (by the day an order was made): this month, last month,
// this year or all time, as ListPurchaseOrders' created_at window [from, to)
// in unix seconds, shop-local. "Perlu tindakan" ignores it: an order waiting
// on the shop must not hide because it is old (a bill past due).

export type Period = "month" | "last" | "year" | "all";
export const PERIODS: readonly Period[] = ["month", "last", "year", "all"];

const at = (y: number, m: number) => BigInt(Math.floor(new Date(y, m - 1, 1).getTime() / 1000));

export function periodWindow(p: Period, now: Date = new Date()): { fromUnix: bigint; toUnix: bigint } {
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  if (p === "all") return { fromUnix: 0n, toUnix: 0n };
  if (p === "year") return { fromUnix: at(y, 1), toUnix: at(y + 1, 1) };
  if (p === "month") return { fromUnix: at(y, m), toUnix: m === 12 ? at(y + 1, 1) : at(y, m + 1) };
  return m === 1 ? { fromUnix: at(y - 1, 12), toUnix: at(y, 1) } : { fromUnix: at(y, m - 1), toUnix: at(y, m) };
}

// listWindow: the window a chip lists under; "Perlu tindakan" = all time.
export const listWindow = (p: Period, action: boolean, now?: Date) => (action ? periodWindow("all") : periodWindow(p, now));

// todayIso is the shop's day as YYYY-MM-DD (local, not UTC).
export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
