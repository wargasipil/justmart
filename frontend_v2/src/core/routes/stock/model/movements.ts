import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { CUSTOM, type DayRange, localWindow } from "../../../lib/period";

// The Mutasi stok page as pure functions: what kind a movement is (its label
// and colour), the type filter as the server's MovementType, the period as a
// created_at range and the day a phone card is grouped under.

export type MovementKind =
  | "sale"
  | "receipt"
  | "moveIn"
  | "moveOut"
  | "count"
  | "adjustment"
  | "return"
  | "purchaseReturn"
  | "writeOff"
  | "other";

// A stocktake's adjustments are ADJUSTMENT movements whose reason the server
// writes as "Stocktake: <session name>" (CompleteStocktake).
const STOCKTAKE_REASON = /^stocktake:/i;

export interface MovementLike {
  type: MovementType;
  qty: number;
  reason: string;
  transferId: string;
}

export function kindOf(m: MovementLike): MovementKind {
  switch (m.type) {
    case MovementType.SALE:
      return "sale";
    case MovementType.PURCHASE:
      return "receipt";
    case MovementType.TRANSFER_IN:
      return "moveIn";
    case MovementType.TRANSFER_OUT:
      return "moveOut";
    case MovementType.ADJUSTMENT:
      return STOCKTAKE_REASON.test(m.reason.trim()) ? "count" : "adjustment";
    case MovementType.RETURN:
      return "return";
    case MovementType.PURCHASE_RETURN:
      return "purchaseReturn";
    case MovementType.WRITE_OFF:
      return "writeOff";
    default:
      // A server older than the transfer types sends them unspecified, with
      // the transfer id set: the sign says which side.
      if (m.transferId) return m.qty < 0 ? "moveOut" : "moveIn";
      return "other";
  }
}

// The type filter. Opname and Penyesuaian are both ADJUSTMENT on the server,
// so they share one choice.
export type KindFilter = "sale" | "receipt" | "moveIn" | "moveOut" | "adjustment" | "return" | "purchaseReturn" | "writeOff";
export const kindFilters: readonly KindFilter[] = [
  "sale",
  "receipt",
  "moveIn",
  "moveOut",
  "adjustment",
  "return",
  "purchaseReturn",
  "writeOff",
];

const FILTER_TYPE: Record<KindFilter, MovementType> = {
  sale: MovementType.SALE,
  receipt: MovementType.PURCHASE,
  moveIn: MovementType.TRANSFER_IN,
  moveOut: MovementType.TRANSFER_OUT,
  adjustment: MovementType.ADJUSTMENT,
  return: MovementType.RETURN,
  purchaseReturn: MovementType.PURCHASE_RETURN,
  writeOff: MovementType.WRITE_OFF,
};

export const filterType = (f: KindFilter | null): MovementType => (f ? FILTER_TYPE[f] : MovementType.UNSPECIFIED);

// signedText puts + or − (a real minus) before a change: "+30", "−3".
export const signedText = (qty: number, n: (v: number) => string) => (qty > 0 ? `+${n(qty)}` : qty < 0 ? `−${n(-qty)}` : n(0));

// qtyColor: stock in green, out red.
export const qtyColor = (qty: number) => (qty > 0 ? "green.fg" : qty < 0 ? "red.fg" : "ink.muted");

export type Period = "today" | "week" | "month" | "all";
export const periods: readonly Period[] = ["today", "week", "month", "all"];

// PeriodSel: a quick choice or a range of the user's own (CUSTOM).
export type PeriodSel = Period | typeof CUSTOM;

const midnight = (now: Date, back: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);

// periodRange is the created_at range of a period in the shop's local days:
// today, the last 7 days, the last 30 days (today included), or everything.
// A custom range covers its days, both ends included (everything when its
// days are missing).
export function periodRange(p: PeriodSel, now: Date = new Date(), range: DayRange | null = null): { fromUnix: bigint; toUnix: bigint } {
  if (p === CUSTOM) return range ? localWindow(range) : { fromUnix: 0n, toUnix: 0n };
  if (p === "all") return { fromUnix: 0n, toUnix: 0n };
  const back = p === "today" ? 0 : p === "week" ? 6 : 29;
  const from = midnight(now, back).getTime() / 1000;
  const to = midnight(now, -1).getTime() / 1000;
  return { fromUnix: BigInt(from), toUnix: BigInt(to) };
}

// dayKey is the local day of a unix time: "2026-12-14" (phone card groups).
export function dayKey(unix: bigint | number): string {
  const d = new Date(Number(unix) * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const isToday = (key: string, now: Date = new Date()) => key === dayKey(Math.floor(now.getTime() / 1000));
