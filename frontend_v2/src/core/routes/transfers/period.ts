// The transfer list's period filter: a picked day range (shop-local) as
// ListTransfers' created_at window, [from, to) in unix seconds.

export interface Period {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD, inclusive
}

function localMidnight(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.floor(new Date(y!, m! - 1, d!).getTime() / 1000);
}

// periodWindow: from = start's local midnight, to = the day AFTER end's local
// midnight (the server's upper bound is exclusive). No period = unbounded (0, 0).
export function periodWindow(p: Period | null): { fromUnix: bigint; toUnix: bigint } {
  if (!p) return { fromUnix: 0n, toUnix: 0n };
  const [y, m, d] = p.end.split("-").map(Number);
  const next = Math.floor(new Date(y!, m! - 1, d! + 1).getTime() / 1000);
  return { fromUnix: BigInt(localMidnight(p.start)), toUnix: BigInt(next) };
}

// lastDays is the quick "last n days" period ending today (today included).
export function lastDays(n: number, now: Date = new Date()): Period {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (n - 1));
  return { start: iso(start), end: iso(now) };
}
