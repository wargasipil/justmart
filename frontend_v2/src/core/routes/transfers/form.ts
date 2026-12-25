import { allocateFefo, type Lot, movable } from "./fefo";

// The "Pindahkan stok" form as plain data: its lines, its checks and the
// CreateTransfer request it becomes. Quantities are BASE units.

export interface LineDraft {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  qty: number | null;
}

export interface TransferDraft {
  from: string | null;
  to: string | null;
  note: string;
  lines: LineDraft[];
}

export type ErrKey = "fromRequired" | "toRequired" | "same" | "noLines" | "qty" | "over" | "loading" | "none";

export interface FieldError {
  key: ErrKey;
  vars?: { n: number };
}

export interface TransferErrors {
  from?: FieldError;
  to?: FieldError;
  lines?: FieldError;
  // line holds one line's answer, by product id.
  line?: Record<string, FieldError>;
}

// LotsOf gives a product's in-stock lots in the source; undefined while they load.
export type LotsOf = (productId: string) => readonly Lot[] | undefined;

export const emptyDraft = (from?: string | null, to?: string | null): TransferDraft => ({
  from: from ?? null,
  to: to && to !== from ? to : null,
  note: "",
  lines: [],
});

// checkTransfer answers next to each field: both warehouses, two different
// ones, at least one line, and per line a whole number from 1 up to what the
// source can move (expired lots excluded, see fefo.ts).
export function checkTransfer(d: TransferDraft, lotsOf: LotsOf, today: string): TransferErrors {
  const e: TransferErrors = {};
  if (!d.from) e.from = { key: "fromRequired" };
  if (!d.to) e.to = { key: "toRequired" };
  else if (d.to === d.from) e.to = { key: "same" };
  if (d.lines.length === 0) e.lines = { key: "noLines" };
  const line: Record<string, FieldError> = {};
  for (const l of d.lines) {
    const lots = lotsOf(l.productId);
    if (l.qty === null || !Number.isInteger(l.qty) || l.qty < 1) line[l.productId] = { key: "qty" };
    else if (!lots) line[l.productId] = { key: "loading" };
    else {
      const has = movable(lots, today);
      if (has === 0) line[l.productId] = { key: "none" };
      else if (l.qty > has) line[l.productId] = { key: "over", vars: { n: has } };
    }
  }
  if (Object.keys(line).length > 0) e.line = line;
  return e;
}

export const hasErrors = (e: TransferErrors) => Object.keys(e).length > 0;

export interface TransferRequest {
  fromWarehouseId: string;
  toWarehouseId: string;
  note: string;
  lines: { batchId: string; qty: number }[];
}

// buildRequest turns a checked draft into CreateTransfer's body: each line
// split over the lots FEFO picks. It throws when a line cannot be covered (the
// check should have caught it).
export function buildRequest(d: TransferDraft, lotsOf: LotsOf, today: string): TransferRequest {
  if (!d.from || !d.to) throw new Error("transfer: warehouses missing");
  const lines: TransferRequest["lines"] = [];
  for (const l of d.lines) {
    const { picks, short } = allocateFefo(lotsOf(l.productId) ?? [], l.qty ?? 0, today);
    if (short > 0 || picks.length === 0) throw new Error(`transfer: not enough stock for ${l.productId}`);
    for (const p of picks) lines.push({ batchId: p.lotId, qty: p.qty });
  }
  return { fromWarehouseId: d.from, toWarehouseId: d.to, note: d.note.trim(), lines };
}

// totalQty is the summary line's number: base units over every line.
export const totalQty = (d: TransferDraft) => d.lines.reduce((s, l) => s + (l.qty ?? 0), 0);

// addLine puts a product on the form once, with 1 to start.
export function addLine(d: TransferDraft, l: Omit<LineDraft, "qty">): TransferDraft {
  if (d.lines.some((x) => x.productId === l.productId)) return d;
  return { ...d, lines: [...d.lines, { ...l, qty: 1 }] };
}

export const removeLine = (d: TransferDraft, productId: string): TransferDraft => ({
  ...d,
  lines: d.lines.filter((l) => l.productId !== productId),
});

export const setQty = (d: TransferDraft, productId: string, qty: number | null): TransferDraft => ({
  ...d,
  lines: d.lines.map((l) => (l.productId === productId ? { ...l, qty } : l)),
});

// readQty reads a typed quantity: digits only, empty as none.
export function readQty(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  return digits === "" ? null : Number(digits);
}

// stepQty is the stepper: +1 / -1, kept between 1 and what the source has
// (max undefined while the lots load: no upper bound yet).
export function stepQty(qty: number | null, delta: number, max?: number): number {
  const next = (qty ?? 0) + delta;
  const top = max === undefined ? next : Math.min(next, Math.max(1, max));
  return Math.max(1, top);
}

// A new source keeps the lines (their hints and checks follow it); a target
// equal to it is cleared. Swap exchanges the two.
export const changeFrom = (d: TransferDraft, from: string): TransferDraft => ({ ...d, from, to: d.to === from ? null : d.to });

// sideChoices is what one side (Dari or Ke) of the form may offer. Owner and
// admin (mine = null) may use every warehouse. Anyone else may only ASK, and
// the server takes a request only when the asker is a member of the source OR
// the target (transfer request rules): so once the other side is a warehouse
// that is not theirs, this side offers only their own warehouses. Then the
// pair the form can make is always one the server accepts, instead of a
// refusal after Kirim.
export function sideChoices<W extends { id: string }>(all: readonly W[], mine: ReadonlySet<string> | null, other: string | null): W[] {
  if (!mine || !other || mine.has(other)) return [...all];
  return all.filter((w) => mine.has(w.id));
}
export const changeTo = (d: TransferDraft, to: string): TransferDraft => ({ ...d, to });
export const swap = (d: TransferDraft): TransferDraft => ({ ...d, from: d.to, to: d.from });
