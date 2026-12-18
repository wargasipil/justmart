import { TenderMethod } from "@gen/pos_iface/v1/sale_pb";

// Bagi bayar (split payment, card R3; the restaurant pack only): one bill
// paid in parts, each part Tunai, QRIS or Kartu. At most one part is cash,
// and only it gives change; the parts must add up to the total exactly.

export type TenderKind = "cash" | "qris" | "card";
export const tenderKinds: readonly TenderKind[] = ["cash", "qris", "card"];

export interface TenderDraft {
  kind: TenderKind;
  // what this part pays of the bill (null = not typed yet)
  amount: number | null;
  // cash only: what was handed over (null = exactly the amount)
  received: number | null;
}

export type SplitProblem = "empty" | "missing" | "twoCash" | "short" | "over" | "under" | null;

export const methodOf = (k: TenderKind): TenderMethod =>
  k === "cash" ? TenderMethod.CASH : k === "qris" ? TenderMethod.QRIS : TenderMethod.CARD;

export const kindOf = (m: TenderMethod): TenderKind => (m === TenderMethod.CASH ? "cash" : m === TenderMethod.QRIS ? "qris" : "card");

// splitStart: the first two parts of a bill, Tunai and QRIS, the bill shared
// half and half (the cash half rounded up to a whole hundred so the QRIS
// part takes the odd rupiah).
export function splitStart(total: number): TenderDraft[] {
  const half = Math.ceil(total / 2 / 100) * 100;
  const cash = Math.min(total, half);
  return [
    { kind: "cash", amount: cash, received: null },
    { kind: "qris", amount: total - cash, received: null },
  ];
}

export const splitSum = (ts: readonly TenderDraft[]) => ts.reduce((n, t) => n + (t.amount ?? 0), 0);

// splitLeft: what is still not covered (negative = the parts exceed the bill).
export const splitLeft = (total: number, ts: readonly TenderDraft[]) => total - splitSum(ts);

// splitChange: the change the cash part gives.
export function splitChange(ts: readonly TenderDraft[]): number {
  const c = ts.find((t) => t.kind === "cash");
  if (!c || c.received === null || c.amount === null) return 0;
  return Math.max(0, c.received - c.amount);
}

// splitProblem: why the split cannot be paid yet (null = it can).
export function splitProblem(total: number, ts: readonly TenderDraft[]): SplitProblem {
  if (ts.length === 0 || total <= 0) return "empty";
  if (ts.some((t) => !t.amount || t.amount <= 0)) return "missing";
  if (ts.filter((t) => t.kind === "cash").length > 1) return "twoCash";
  const cash = ts.find((t) => t.kind === "cash");
  if (cash && cash.received !== null && cash.received < (cash.amount ?? 0)) return "short";
  const left = splitLeft(total, ts);
  if (left > 0) return "under";
  if (left < 0) return "over";
  return null;
}

// fillLast: the last part takes whatever is left (the cashier types the
// first parts; the last one follows).
export function fillLast(total: number, ts: readonly TenderDraft[]): TenderDraft[] {
  if (ts.length === 0) return [];
  const head = ts.slice(0, -1);
  const rest = total - splitSum(head);
  return [...head, { ...ts[ts.length - 1]!, amount: Math.max(0, rest) }];
}

// tenderRequest: CompleteSale's tenders.
export const tenderRequest = (ts: readonly TenderDraft[]) =>
  ts.map((t) => ({
    method: methodOf(t.kind),
    amount: BigInt(t.amount ?? 0),
    received: BigInt(t.kind === "cash" && t.received !== null ? t.received : 0),
  }));
