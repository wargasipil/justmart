// The Meja screen's rules (card R7, mockups resto_meja_1 + resto_split_1),
// pure so they are unit-tested (model.test.ts).
import type { DiningTable } from "@gen/pos_iface/v1/table_pb";
import type { Sale, SaleItem } from "@gen/pos_iface/v1/sale_pb";

// A table's card: white = free, indigo = taken, amber = open longer than the
// shop's "Meja lama terbuka" minutes.
export type CardState = "free" | "taken" | "long";

export function minutesOpen(t: Pick<DiningTable, "billCount" | "openedAt">, nowSec: number): number {
  if (t.billCount === 0 || t.openedAt <= 0n) return 0;
  return Math.max(0, Math.floor((nowSec - Number(t.openedAt)) / 60));
}

export function cardState(t: Pick<DiningTable, "billCount" | "openedAt">, nowSec: number, tooLongMin: number): CardState {
  if (t.billCount === 0) return "free";
  return minutesOpen(t, nowSec) >= tooLongMin ? "long" : "taken";
}

// equalParts: a total split in n parts, the odd rupiah on the earlier parts
// (the server's NextPartAmount gives the same, part by part).
export function equalParts(total: number, n: number): number[] {
  if (n < 1 || total <= 0) return [];
  const out: number[] = [];
  let rest = total;
  for (let left = n; left > 0; left--) {
    const part = left === 1 ? rest : Math.ceil(rest / left);
    out.push(part);
    rest -= part;
  }
  return out;
}

// evenly: the parts are all the same (the "Pas dibagi 5, tanpa sisa" line).
export const evenly = (parts: number[]) => parts.every((p) => p === parts[0]);

// Where a dish is: not sent yet ("Baru"), or with the kitchen ("Di dapur";
// Siap / Diantar come with the kitchen screen, card R8).
export type LineStatus = "new" | "kitchen" | "partly";
export function lineStatus(it: Pick<SaleItem, "qty" | "firedQty">): LineStatus {
  if (it.firedQty <= 0) return "new";
  return it.firedQty >= it.qty ? "kitchen" : "partly";
}

// ---- Pisah bill > Per menu ----
// A plan: how many portions of each line move to the other bill.
export type SplitPlan = Readonly<Record<string, number>>;

export function moveOne(plan: SplitPlan, it: Pick<SaleItem, "id" | "qty">): SplitPlan {
  const n = plan[it.id] ?? 0;
  return n >= it.qty ? plan : { ...plan, [it.id]: n + 1 };
}

export function backOne(plan: SplitPlan, id: string): SplitPlan {
  const n = plan[id] ?? 0;
  if (n <= 0) return plan;
  const next = { ...plan, [id]: n - 1 };
  if (next[id] === 0) delete (next as Record<string, number>)[id];
  return next;
}

// Each line's price per portion (what the line costs now / its qty).
const each = (it: Pick<SaleItem, "lineTotal" | "qty">) => (it.qty > 0 ? Number(it.lineTotal) / it.qty : 0);

// planTotals: what stays and what moves, in money and portions. The service
// charge follows each bill (the server recomputes it).
export function planTotals(items: readonly Pick<SaleItem, "id" | "qty" | "lineTotal">[], plan: SplitPlan) {
  let stay = 0;
  let move = 0;
  let stayQty = 0;
  let moveQty = 0;
  for (const it of items) {
    const m = Math.min(plan[it.id] ?? 0, it.qty);
    move += Math.round(each(it) * m);
    stay += Number(it.lineTotal) - Math.round(each(it) * m);
    moveQty += m;
    stayQty += it.qty - m;
  }
  return { stay, move, stayQty, moveQty };
}

// splitProblem: why the split cannot go ahead ("" = it can).
export function splitProblem(items: readonly Pick<SaleItem, "id" | "qty" | "lineTotal">[], plan: SplitPlan): "" | "nothing" | "all" {
  const { stayQty, moveQty } = planTotals(items, plan);
  if (moveQty === 0) return "nothing";
  if (stayQty === 0) return "all";
  return "";
}

export const planLines = (plan: SplitPlan) =>
  Object.entries(plan)
    .filter(([, q]) => q > 0)
    .map(([itemId, qty]) => ({ itemId, qty }));

// billOwed: what a bill still costs (a Bagi rata bill: minus its paid parts).
export function billOwed(s: Pick<Sale, "total" | "tenders" | "splitParts">): number {
  let paid = 0;
  if (s.splitParts > 0) for (const t of s.tenders) if (t.partNo > 0) paid += Number(t.amount);
  return Number(s.total) - paid;
}

// nextTableName: a name for one more table in a list ("11" after "10").
export function nextTableName(names: readonly string[]): string {
  let max = 0;
  for (const n of names) if (/^\d+$/.test(n)) max = Math.max(max, Number(n));
  return String(max + 1);
}
