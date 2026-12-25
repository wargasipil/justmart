// The "Kesepakatan baru" form and the Ubah dialog: their fields, the lines a
// product search adds, the checks (pure, unit-tested in form.test.ts) and the
// CreatePriceAgreements request. Days are ISO "YYYY-MM-DD" or "" (none);
// prices whole rupiah.

export interface UnitOption {
  id: string;
  name: string;
  factor: bigint;
}

// The unit fields of a ProductUnit the form reads.
export interface UnitLike extends UnitOption {
  active: boolean;
  purchasable: boolean;
  sortOrder: number;
}

export interface AgrLine {
  key: number;
  productId: string;
  name: string;
  sku: string;
  units: UnitOption[];
  unitId: string;
  price: number | null;
}

export interface AgrForm {
  supplierId: string;
  from: string;
  until: string;
  lines: AgrLine[];
}

// An agreement the supplier already has (active). Since card BF2 (v2.1.1) the
// server keeps several active agreements per supplier, product and unit as
// long as their dates do not overlap (next year's price entered early).
export interface Existing {
  productId: string;
  productUnitId: string;
  validFrom: string;
  validUntil: string;
}

export const newForm = (supplierId: string, today: string): AgrForm => ({ supplierId, from: today, until: "", lines: [] });

// buyUnits are the units a product is bought in: its active purchasable units
// in their order; a product with none marked purchasable offers every active
// unit (older catalogs never set the flag).
export function buyUnits(units: readonly UnitLike[]): UnitOption[] {
  const active = units.filter((u) => u.active).sort((a, b) => a.sortOrder - b.sortOrder);
  const buy = active.filter((u) => u.purchasable);
  return (buy.length > 0 ? buy : active).map(({ id, name, factor }) => ({ id, name, factor }));
}

const nextKey = (f: AgrForm) => Math.max(0, ...f.lines.map((l) => l.key)) + 1;

// addLine adds a product in the first of its units the form does not have yet
// (the first unit when it has them all: the check then shows the double).
export function addLine(f: AgrForm, p: { id: string; name: string; sku: string; units: UnitOption[] }): AgrForm {
  const taken = f.lines.filter((l) => l.productId === p.id).map((l) => l.unitId);
  const unit = p.units.find((u) => !taken.includes(u.id)) ?? p.units[0];
  const line: AgrLine = { key: nextKey(f), productId: p.id, name: p.name, sku: p.sku, units: p.units, unitId: unit?.id ?? "", price: null };
  return { ...f, lines: [...f.lines, line] };
}

export const setLine = (f: AgrForm, key: number, change: Partial<AgrLine>): AgrForm => ({
  ...f,
  lines: f.lines.map((l) => (l.key === key ? { ...l, ...change } : l)),
});

export const removeLine = (f: AgrForm, key: number): AgrForm => ({ ...f, lines: f.lines.filter((l) => l.key !== key) });

// overlaps: two day ranges (ISO "YYYY-MM-DD", "" = open on that side, both
// ends inclusive) share at least one day. The server's datesOverlap.
export function overlaps(aFrom: string, aUntil: string, bFrom: string, bUntil: string): boolean {
  if (aFrom && bUntil && aFrom > bUntil) return false;
  if (bFrom && aUntil && bFrom > aUntil) return false;
  return true;
}

// A line's conflict: the same product and unit on an earlier line (its
// number), or an active agreement the supplier already has for them whose
// dates overlap the form's.
export type Conflict = { kind: "line"; n: number } | { kind: "agreement"; validFrom: string; validUntil: string };

export interface LineErrors {
  price?: boolean;
  unit?: boolean;
  conflict?: Conflict;
}

export interface AgrErrors {
  supplier?: boolean;
  until?: boolean;
  noLines?: boolean;
  lines: Record<number, LineErrors>;
}

// conflictOf answers one line against the lines before it, then against the
// supplier's existing active agreements.
export function conflictOf(f: AgrForm, index: number, existing: readonly Existing[]): Conflict | undefined {
  const l = f.lines[index];
  if (!l || !l.unitId) return undefined;
  const twin = f.lines.findIndex((o, i) => i < index && o.productId === l.productId && o.unitId === l.unitId);
  if (twin >= 0) return { kind: "line", n: twin + 1 };
  const hit = existing.find(
    (e) => e.productId === l.productId && e.productUnitId === l.unitId && overlaps(f.from, f.until, e.validFrom, e.validUntil),
  );
  return hit ? { kind: "agreement", validFrom: hit.validFrom, validUntil: hit.validUntil } : undefined;
}

// badDates: an end before the start (the same day is fine, as on the server).
export const badDates = (from: string, until: string) => !!from && !!until && until < from;

// checkForm: a supplier, an end not before the start, at least one line, each
// with a unit, a price above zero and no conflict.
export function checkForm(f: AgrForm, existing: readonly Existing[]): AgrErrors {
  const e: AgrErrors = { lines: {} };
  if (!f.supplierId) e.supplier = true;
  if (badDates(f.from, f.until)) e.until = true;
  if (f.lines.length === 0) e.noLines = true;
  f.lines.forEach((l, i) => {
    const le: LineErrors = {};
    if (l.price === null || l.price <= 0) le.price = true;
    if (!l.unitId) le.unit = true;
    const c = conflictOf(f, i, existing);
    if (c) le.conflict = c;
    if (le.price || le.unit || le.conflict) e.lines[l.key] = le;
  });
  return e;
}

// conflictsOnly keeps the lines' conflicts (known as soon as a line is there)
// and leaves the empty fields for after Save.
export const conflictsOnly = (e: AgrErrors): AgrErrors => ({
  lines: Object.fromEntries(
    Object.entries(e.lines)
      .filter(([, l]) => l.conflict)
      .map(([k, l]) => [k, { conflict: l.conflict }]),
  ),
});

export const headErrors = (e: AgrErrors) => [e.supplier, e.until].filter(Boolean).length;
export const lineErrors = (e: AgrErrors) =>
  (e.noLines ? 1 : 0) + Object.values(e.lines).reduce((n, l) => n + (l.price ? 1 : 0) + (l.unit ? 1 : 0) + (l.conflict ? 1 : 0), 0);
export const hasErrors = (e: AgrErrors) => headErrors(e) + lineErrors(e) > 0;

// requestOf is the CreatePriceAgreements request: one supplier, a line per
// product and unit, the form's dates on every line.
export function requestOf(f: AgrForm) {
  return {
    supplierId: f.supplierId,
    items: f.lines.map((l) => ({
      productId: l.productId,
      productUnitId: l.unitId,
      price: BigInt(Math.round(l.price ?? 0)),
      validFrom: f.from,
      validUntil: f.until,
      note: "",
    })),
  };
}

// Where a refused save is shown: the server's token names a field (the
// shared catalog's field name); the batch call does not say WHICH line, so a
// line-level refusal goes to the lines card (the page then re-reads the
// supplier's agreements, which marks the conflicting line).
export type ServerTarget = "supplier" | "until" | "lines" | "toast";

export function serverTarget(field: string | undefined): ServerTarget {
  switch (field) {
    case "supplierId":
      return "supplier";
    case "validUntil":
    case "validFrom":
      return "until";
    case "productId":
    case "productUnitId":
    case "price":
      return "lines";
    default:
      return "toast";
  }
}

// The Ubah dialog: price, dates, note.
export interface EditForm {
  price: number | null;
  from: string;
  until: string;
  note: string;
}

export function checkEdit(f: EditForm): { price?: boolean; until?: boolean } {
  const e: { price?: boolean; until?: boolean } = {};
  if (f.price === null || f.price <= 0) e.price = true;
  if (badDates(f.from, f.until)) e.until = true;
  return e;
}

// lastBuyOf is the "terakhir beli" hint of a line: the supplier's last net
// price per base unit (ListSupplierRestocks) times the unit's factor; null
// when never bought from this supplier.
export function lastBuyOf(lastPerBase: bigint | undefined, factor: bigint): bigint | null {
  if (!lastPerBase || lastPerBase <= 0n) return null;
  return lastPerBase * (factor > 0n ? factor : 1n);
}
