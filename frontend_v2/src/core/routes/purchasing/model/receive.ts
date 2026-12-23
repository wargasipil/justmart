// "Terima barang": the lines still to come (filled with what is left), the
// unit each is counted in (the order line's, or any other unit the product is
// bought in: "ordered in box, came as strips"; the server keeps base units),
// the batch and expiry each needs, its checks and the CreateReceipt request.
// Pure. Expiry is typed the way it is printed on an
// Indonesian pack (the old frontend's lib/expiry rules): "0327" / "03/27" =
// end of March 2027, "050327" / "05/03/2027" = 5 March 2027.

export type ExpiryKind = "typed" | "default" | "none";

// A unit a line can be counted in: the product's active purchasable units plus
// the order line's own unit (always, at the factor the order was counted in,
// even once it is no longer bought: the server accepts it too).
export interface RecvUnit {
  id: string;
  name: string;
  factor: number; // base units in one
}

export interface ReceiveLine {
  itemId: string; // purchase_order_item_id
  productId: string;
  name: string;
  units: RecvUnit[]; // what the picker offers, largest first
  lineUnitId: string; // the order line's own unit
  baseUnit: string; // the base unit's name ("" when unknown)
  unitId: string; // the chosen unit
  unitName: string;
  factor: number;
  orderedBase: number; // base units
  beforeBase: number; // came in before, base units
  leftBase: number; // still to come, base units
  ordered: number; // in the chosen unit, rounded down
  before: number; // in the chosen unit, rounded down
  left: number; // whole chosen units still to come
  qty: string; // in the chosen unit
  batch: string;
  expiry: string; // as typed ("" when none yet)
  kind: ExpiryKind; // "default": prefilled from the product, "none": does not expire
}

export interface ReceiveForm {
  invoiceNo: string;
  receivedAt: string; // YYYY-MM-DD
  note: string;
  lines: ReceiveLine[];
}

export interface ItemLike {
  id: string;
  productId: string;
  productName: string;
  productUnitId: string;
  unitName: string;
  unitFactor: bigint;
  orderedQty: number; // base
  receivedQty: number; // base
}

// What a product's new lots get as expiry at receive (GetProductExpiryDefaults).
export interface ExpiryRule {
  // "manual": typed from the pack; "months": received + n months, end of that
  // month; "none": the goods do not expire.
  mode: "manual" | "months" | "none";
  months: number;
  prescription: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad2(m)}-${pad2(d)}`;
const daysIn = (y: number, m: number) => new Date(y, m, 0).getDate();
export const endOfMonthIso = (y: number, m: number) => isoOf(y, m, daysIn(y, m));

function year4(s: string): number | null {
  if (s.length === 2) return 2000 + Number(s);
  if (s.length === 4) {
    const y = Number(s);
    return y >= 2000 && y <= 2099 ? y : null;
  }
  return null;
}
function monthOnly(mm: string, yy: string): string | null {
  const m = Number(mm);
  const y = year4(yy);
  if (y == null || mm.length > 2 || m < 1 || m > 12) return null;
  return endOfMonthIso(y, m);
}
function exact(dd: string, mm: string, yy: string): string | null {
  const d = Number(dd);
  const m = Number(mm);
  const y = year4(yy);
  if (y == null || dd.length > 2 || mm.length > 2 || m < 1 || m > 12) return null;
  if (d < 1 || d > daysIn(y, m)) return null;
  return isoOf(y, m, d);
}

// parseExpiry reads a pack's expiry into YYYY-MM-DD, or null.
export function parseExpiry(text: string): string | null {
  const t = text.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const [y, m, d] = t.split("-");
    return exact(d!, m!, y!);
  }
  const parts = t.split(/[\s/.-]+/).filter(Boolean);
  if (parts.length === 0 || parts.some((p) => !/^\d+$/.test(p))) return null;
  if (parts.length === 1) {
    const s = parts[0]!;
    if (s.length === 4) return monthOnly(s.slice(0, 2), s.slice(2));
    if (s.length === 6) return monthOnly(s.slice(0, 2), s.slice(2)) ?? exact(s.slice(0, 2), s.slice(2, 4), s.slice(4));
    if (s.length === 8) return exact(s.slice(0, 2), s.slice(2, 4), s.slice(4));
    return null;
  }
  if (parts.length === 2) return monthOnly(parts[0]!, parts[1]!);
  if (parts.length === 3) return exact(parts[0]!, parts[1]!, parts[2]!);
  return null;
}

// expiryText shows a date the way the field takes it back: "31/03/2027".
export function expiryText(iso: string): string {
  const [y, m, d] = iso.split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
}

// defaultExpiry: what a line starts with. A prescription medicine in a
// pharmacy is never prefilled (an estimate that runs late is how expired
// stock gets sold).
export function defaultExpiry(rule: ExpiryRule | undefined, receivedAt: string, pharmacy: boolean): { kind: ExpiryKind; expiry: string } {
  if (!rule || (pharmacy && rule.prescription)) return { kind: "typed", expiry: "" };
  if (rule.mode === "none") return { kind: "none", expiry: "" };
  if (rule.mode !== "months" || rule.months <= 0) return { kind: "typed", expiry: "" };
  const [y, m] = receivedAt.split("-").map(Number);
  if (!y || !m) return { kind: "typed", expiry: "" };
  const idx = m - 1 + rule.months;
  return { kind: "default", expiry: expiryText(endOfMonthIso(y + Math.floor(idx / 12), (idx % 12) + 1)) };
}

// The product as the receive form needs it (GetProduct): its base unit's name
// and its units.
export interface RecvProduct {
  unit: string; // base unit name
  units: readonly { id: string; name: string; factor: bigint; isBase: boolean; active: boolean; purchasable: boolean }[];
}

// recvUnits: what a line may be counted in, largest first. The product's
// active purchasable units, and the order line's own unit with the name and
// factor the order was counted in (it replaces the product's entry of the same
// id, and stays when the unit is no longer bought or the product is gone).
export function recvUnits(it: ItemLike, p: RecvProduct | undefined): RecvUnit[] {
  const lineUnit: RecvUnit = { id: it.productUnitId, name: it.unitName, factor: Number(it.unitFactor) || 1 };
  const out: RecvUnit[] = (p?.units ?? [])
    .filter((u) => u.active && u.purchasable && u.id !== it.productUnitId)
    .map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor) || 1 }));
  if (it.productUnitId) out.push(lineUnit);
  if (out.length === 0) out.push(lineUnit);
  return out.sort((a, b) => b.factor - a.factor);
}

// baseUnitOf: the base unit's name (the product's, else a factor-1 unit).
function baseUnitOf(p: RecvProduct | undefined, units: readonly RecvUnit[]): string {
  return p?.unit || p?.units.find((u) => u.isBase)?.name || units.find((u) => u.factor === 1)?.name || "";
}

// inUnit fills the per-unit figures of a line for the unit it is counted in.
function inUnit(l: Omit<ReceiveLine, "ordered" | "before" | "left">): ReceiveLine {
  const f = Math.max(1, l.factor);
  return { ...l, ordered: Math.floor(l.orderedBase / f), before: Math.floor(l.beforeBase / f), left: Math.floor(l.leftBase / f) };
}

// startUnit: a line starts in the order line's own unit when what is left is
// whole units of it; otherwise in the largest unit that holds it exactly (a
// delivery that came partly in strips leaves 15 strip, not "1 box").
function startUnit(units: readonly RecvUnit[], lineUnitId: string, leftBase: number): RecvUnit {
  const own = units.find((u) => u.id === lineUnitId) ?? units[0]!;
  if (leftBase % own.factor === 0) return own;
  return units.find((u) => leftBase % u.factor === 0) ?? own;
}

// chooseUnit switches a line to another unit. The amount typed so far is kept
// when it is whole units of the new one (2 box = 20 strip); otherwise the line
// starts empty rather than rounding what came in.
export function chooseUnit(l: ReceiveLine, unitId: string): ReceiveLine {
  const u = l.units.find((x) => x.id === unitId);
  if (!u || u.id === l.unitId) return l;
  const q = qtyOf(l);
  const base = q >= 0 ? q * l.factor : -1;
  const qty = base >= 0 && base % u.factor === 0 ? String(base / u.factor) : "";
  return inUnit({ ...l, unitId: u.id, unitName: u.name, factor: u.factor, qty });
}

// mixedQty writes base units in the line's units from the chosen one down:
// 230 tablets with box 100 / strip 10 = 2 box + 3 strip. Exact: what no unit
// holds is left in the base unit. [] for 0.
export function mixedQty(base: number, l: Pick<ReceiveLine, "units" | "factor" | "baseUnit">): { n: number; unit: string }[] {
  const steps = l.units.filter((u) => u.factor <= l.factor && u.factor > 1);
  const out: { n: number; unit: string }[] = [];
  let rest = base;
  for (const u of steps) {
    const n = Math.floor(rest / u.factor);
    if (n > 0) out.push({ n, unit: u.name });
    rest -= n * u.factor;
  }
  if (rest > 0) out.push({ n: rest, unit: l.baseUnit });
  return out;
}

// baseOf: how many base units the typed quantity is (-1 when not a number).
export const baseOf = (l: ReceiveLine) => {
  const q = qtyOf(l);
  return q < 0 ? -1 : q * l.factor;
};

export function startReceive(
  items: readonly ItemLike[],
  rules: ReadonlyMap<string, ExpiryRule>,
  today: string,
  pharmacy: boolean,
  products: ReadonlyMap<string, RecvProduct> = new Map(),
): ReceiveForm {
  const lines = items
    .filter((it) => it.receivedQty < it.orderedQty)
    .map((it): ReceiveLine => {
      const p = products.get(it.productId);
      const units = recvUnits(it, p);
      const leftBase = it.orderedQty - it.receivedQty;
      const u = startUnit(units, it.productUnitId, leftBase);
      const line = inUnit({
        itemId: it.id,
        productId: it.productId,
        name: it.productName,
        units,
        lineUnitId: it.productUnitId,
        baseUnit: baseUnitOf(p, units),
        unitId: u.id,
        unitName: u.name,
        factor: u.factor,
        orderedBase: it.orderedQty,
        beforeBase: it.receivedQty,
        leftBase,
        qty: "",
        batch: "",
        ...defaultExpiry(rules.get(it.productId), today, pharmacy),
      });
      return { ...line, qty: String(line.left) };
    });
  return { invoiceNo: "", receivedAt: today, note: "", lines };
}

export type ExpiryError = "required" | "format" | "past";

export interface LineErrors {
  qty?: boolean;
  expiry?: ExpiryError;
}

export interface ReceiveErrors {
  none?: boolean; // every quantity is 0
  receivedAt?: boolean; // in the future
  lines: Record<string, LineErrors>;
}

const qtyOf = (l: ReceiveLine) => (/^\d+$/.test(l.qty.trim()) ? Number(l.qty) : -1);

export const receiveCount = (f: ReceiveForm) => f.lines.reduce((s, l) => s + Math.max(0, qtyOf(l)), 0);

// unitOfLines is the one unit every line is in, or null when they differ.
export function unitOfLines(lines: readonly { unitName: string }[]): string | null {
  const names = new Set(lines.map((l) => l.unitName));
  return names.size === 1 ? lines[0]!.unitName : null;
}

// expiredOn: a lot is expired once its date is BEFORE the day (it can still be
// sold on its expiry date; the server's common.ExpiryPassed).
export const pastExpiry = (l: ReceiveLine, today: string) => {
  if (l.kind === "none" || qtyOf(l) <= 0) return false;
  const iso = parseExpiry(l.expiry);
  return !!iso && iso < today;
};

// checkReceive (Justmart's rules): each quantity a whole number from 0 to
// what is left, at least one above 0; a line that came in needs an expiry
// (unless the goods do not expire); the day is not in the future. A pharmacy
// may not take in a lot that already expired (the server refuses it too); a
// retail shop is only warned (pastExpiry). Batch number and the supplier's
// invoice number are optional.
export function checkReceive(f: ReceiveForm, today: string, pharmacy: boolean): ReceiveErrors {
  const e: ReceiveErrors = { lines: {} };
  if (f.receivedAt > today) e.receivedAt = true;
  for (const l of f.lines) {
    const q = qtyOf(l);
    const le: LineErrors = {};
    if (q < 0 || q > l.left) le.qty = true;
    if (q > 0 && l.kind !== "none") {
      if (!l.expiry.trim()) le.expiry = "required";
      else if (!parseExpiry(l.expiry)) le.expiry = "format";
      else if (pharmacy && pastExpiry(l, today)) le.expiry = "past";
    }
    if (le.qty || le.expiry) e.lines[l.itemId] = le;
  }
  if (Object.keys(e.lines).length === 0 && receiveCount(f) === 0) e.none = true;
  return e;
}

export const hasErrors = (e: ReceiveErrors) => !!e.none || !!e.receivedAt || Object.keys(e.lines).length > 0;

// ExpirySource on the wire: 1 ENTERED, 2 DEFAULT, 3 NONE.
const SOURCE = { typed: 1, default: 2, none: 3 } as const;

// requestOf is CreateReceipt's body: only the lines that came in.
export function requestOf(poId: string, f: ReceiveForm) {
  return {
    purchaseOrderId: poId,
    receivedAt: f.receivedAt,
    invoiceNo: f.invoiceNo.trim(),
    note: f.note.trim(),
    lines: f.lines
      .filter((l) => qtyOf(l) > 0)
      .map((l) => {
        // A default typed over is the user's own date (the row sets kind "typed").
        const kind: ExpiryKind = l.kind;
        return {
          purchaseOrderItemId: l.itemId,
          qty: qtyOf(l),
          productUnitId: l.unitId,
          batchNumber: l.batch.trim(),
          expiryDate: kind === "none" ? "" : (parseExpiry(l.expiry) ?? ""),
          expirySource: SOURCE[kind],
        };
      }),
  };
}
