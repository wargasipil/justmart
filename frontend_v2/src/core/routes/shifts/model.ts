// Buka / Tutup kasir (card R4): the pure parts of the shift screens, tested
// in Node. A PC remembers its drawer per warehouse; the close counts notes
// per denomination plus the coins as one amount; the report is built from
// the server's figures.

// The notes a close counts, largest first (Rupiah in circulation); coins are
// one amount.
export const DENOMINATIONS = [100_000, 50_000, 20_000, 10_000, 5_000, 2_000, 1_000] as const;

// ---- this PC's drawer ----

export const DRAWER_KEY = "justmart_pos_drawer";

type Store = Pick<Storage, "getItem" | "setItem">;

function readMap(storage: Pick<Storage, "getItem">): Record<string, string> {
  try {
    const v = JSON.parse(storage.getItem(DRAWER_KEY) ?? "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return {};
  }
}

// savedDrawer is this PC's drawer in a warehouse ("" = none chosen yet: the
// server gives the warehouse's first drawer).
export function savedDrawer(warehouseId: string, storage: Pick<Storage, "getItem"> = localStorage): string {
  return readMap(storage)[warehouseId] ?? "";
}

export function saveDrawer(warehouseId: string, drawerId: string, storage: Store = localStorage) {
  const m = readMap(storage);
  if (drawerId) m[warehouseId] = drawerId;
  else delete m[warehouseId];
  storage.setItem(DRAWER_KEY, JSON.stringify(m));
}

// ---- the count ----

// A count as typed: notes per denomination (null = not typed) and the coins.
export interface CountDraft {
  notes: Record<number, number | null>;
  coins: number | null;
}

export const emptyCount = (): CountDraft => ({ notes: {}, coins: null });

export const noteTotal = (d: CountDraft, denomination: number) => denomination * (d.notes[denomination] ?? 0);

export function countTotal(d: CountDraft): number {
  return DENOMINATIONS.reduce((s, den) => s + noteTotal(d, den), 0) + (d.coins ?? 0);
}

// countLines is the request's count (typed, non-zero notes only).
export function countLines(d: CountDraft): { denomination: bigint; count: number }[] {
  return DENOMINATIONS.filter((den) => (d.notes[den] ?? 0) > 0).map((den) => ({ denomination: BigInt(den), count: d.notes[den]! }));
}

// counted = nothing typed yet (the close button waits for a count).
export const counted = (d: CountDraft) => d.coins !== null || Object.values(d.notes).some((n) => n !== null);

export type Tone = "short" | "over" | "even";

export const differenceTone = (diff: number): Tone => (diff < 0 ? "short" : diff > 0 ? "over" : "even");

// ---- the report ----

export interface ShiftLike {
  drawerName: string;
  openedByName: string;
  closedByName: string;
  openedAt: bigint;
  closedAt: bigint;
  openingCash: bigint;
  expectedCash: bigint;
  countedCash: bigint;
  difference: bigint;
  cashSales: bigint;
  cashIn: bigint;
  cashOut: bigint;
  cashRefunds: bigint;
  refundCount: number;
  saleCount: number;
  itemsSold: bigint;
  discounts: bigint;
  serviceCharges: bigint;
  takings: { method: string; amount: bigint }[];
  moves: { direction: number; amount: bigint; note: string }[];
}

export type LineKey =
  | "opening"
  | "cashSales"
  | "nonCash"
  | "qris"
  | "card"
  | "credit"
  | "cashIn"
  | "cashOut"
  | "refunds"
  | "expected"
  | "counted"
  | "difference"
  | "items"
  | "discounts"
  | "service";

export interface ReportLine {
  key: LineKey;
  amount: number;
  // Words the line carries (the cash-out notes, the refund count).
  note?: string;
  n?: number;
  negative?: boolean;
  money: boolean;
}

const takingKey: Record<string, LineKey> = { NON_CASH: "nonCash", QRIS: "qris", CARD: "card", CREDIT: "credit" };

const IN = 1;

// reportGroups is the Laporan shift in the mockup's three blocks: the money
// in and out, the cash check, and what was sold. Optional lines appear only
// when they hold something; the cash check only once the shift is closed
// (an open shift shows the expected cash alone).
export function reportGroups(s: ShiftLike, closed: boolean): ReportLine[][] {
  const money: ReportLine[] = [
    { key: "opening", amount: Number(s.openingCash), money: true },
    { key: "cashSales", amount: Number(s.cashSales), money: true },
  ];
  for (const tk of s.takings) {
    const k = takingKey[tk.method];
    if (k && tk.amount !== 0n) money.push({ key: k, amount: Number(tk.amount), money: true });
  }
  const notes = (dir: "in" | "out") =>
    s.moves
      .filter((m) => (m.direction === IN) === (dir === "in"))
      .map((m) => m.note)
      .filter(Boolean)
      .join(", ");
  if (s.cashIn > 0n) money.push({ key: "cashIn", amount: Number(s.cashIn), note: notes("in"), money: true });
  if (s.cashOut > 0n) money.push({ key: "cashOut", amount: Number(s.cashOut), note: notes("out"), negative: true, money: true });
  if (s.cashRefunds > 0n) money.push({ key: "refunds", amount: Number(s.cashRefunds), n: s.refundCount, negative: true, money: true });

  const check: ReportLine[] = [{ key: "expected", amount: Number(s.expectedCash), money: true }];
  if (closed) {
    check.push({ key: "counted", amount: Number(s.countedCash), money: true });
    check.push({ key: "difference", amount: Number(s.difference), money: true });
  }

  const sold: ReportLine[] = [{ key: "items", amount: Number(s.itemsSold), money: false }];
  if (s.discounts > 0n) sold.push({ key: "discounts", amount: Number(s.discounts), money: true });
  if (s.serviceCharges > 0n) sold.push({ key: "service", amount: Number(s.serviceCharges), money: true });
  return [money, check, sold];
}

// waText is the report as a WhatsApp message: a title line, then one
// "label: value" line per report line. label/value come from the screen's
// own words, so the message reads like the page.
export function waText(title: string, sub: string, groups: ReportLine[][], label: (l: ReportLine) => string, value: (l: ReportLine) => string): string {
  const blocks = groups.map((g) => g.map((l) => `${label(l)}: ${value(l)}`).join("\n"));
  return [`*${title}*`, sub, "", blocks.join("\n\n")].join("\n");
}
