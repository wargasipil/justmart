// Stock shown in a larger unit (the old list's "Satuan" popover, ported from
// frontend/src/lib/stockUnit.ts): a pharmacy that sells by strip or box can
// read the list in strips instead of tablets. The choice is per BASE unit
// ("tablet" -> "strip", "botol" -> raw), because the same pack name means a
// different size on every product; each row is divided by its OWN pack's size.

// The minimal shapes these rules read (a ProductUnit / a UnitBase).
export interface UnitLike {
  name: string;
  factor: bigint;
  isBase: boolean;
  active: boolean;
  sortOrder: number;
}
export interface UnitBaseLike {
  name: string;
  active: boolean;
  derivatives: readonly { name: string; active: boolean; sortOrder: number }[];
}

// StockUnitsByBase: base unit name -> the pack name to show ("" = base count).
export type StockUnitsByBase = Readonly<Record<string, string>>;

// StockIn is a stock figure in the unit picked: `qty` whole packs, plus the
// loose base units left over when the pack does not divide it.
export interface StockIn {
  qty: bigint;
  unit: string;
  // rest: base units over the whole packs (0 when it divides or no pack).
  rest: bigint;
  baseUnit: string;
}

// stockIn reads `qty` (base units) in the pack the shop picked for this
// row's base unit. No choice, or the product has no such active pack, = the
// base count. Whole packs round toward zero (a negative stock stays honest).
export function stockIn(qty: bigint, units: readonly UnitLike[], baseUnit: string, byBase: StockUnitsByBase): StockIn {
  const raw = { qty, unit: baseUnit, rest: 0n, baseUnit };
  const pick = (baseUnit && byBase[baseUnit]) || "";
  if (!pick) return raw;
  const u = units.find((x) => x.active && !x.isBase && x.name === pick);
  if (!u || u.factor < 2n) return raw;
  return { qty: qty / u.factor, unit: u.name, rest: qty % u.factor, baseUnit };
}

// stockText: "12 strip" or "12 strip + 4 tablet" (with the rest), using the
// caller's number format.
export function stockText(s: StockIn, num: (n: bigint) => string): string {
  const main = s.unit ? `${num(s.qty)} ${s.unit}` : num(s.qty);
  return s.rest !== 0n ? `${main} + ${num(s.rest)} ${s.baseUnit}` : main;
}

// StockUnitGroup: one base unit and the pack names it can be shown in.
export interface StockUnitGroup {
  baseName: string;
  packs: string[];
}

// unitGroups gives one group per base unit that HAS a pack to choose: the
// unit catalog (Settings > Satuan) is the list, plus pack names the rows on
// screen use that the catalog lacks (units typed before the catalog). Packs
// in the catalog's order, then by name; bases by name.
export function unitGroups(
  catalog: readonly UnitBaseLike[],
  rows: readonly { unit: string; units: readonly UnitLike[] }[],
): StockUnitGroup[] {
  const groups = new Map<string, Map<string, number>>();
  for (const b of catalog) {
    if (!b.active) continue;
    const m = groups.get(b.name) ?? new Map<string, number>();
    for (const d of b.derivatives) if (d.active) m.set(d.name, d.sortOrder);
    groups.set(b.name, m);
  }
  for (const r of rows) {
    if (!r.unit) continue;
    const m = groups.get(r.unit) ?? new Map<string, number>();
    for (const u of r.units) if (u.active && !u.isBase && !m.has(u.name)) m.set(u.name, u.sortOrder);
    groups.set(r.unit, m);
  }
  return [...groups.entries()]
    .filter(([, packs]) => packs.size > 0)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([baseName, packs]) => ({
      baseName,
      packs: [...packs.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([n]) => n),
    }));
}

// pickedCount: how many base units are shown in a pack (the menu's badge).
export function pickedCount(groups: readonly StockUnitGroup[], byBase: StockUnitsByBase): number {
  return groups.filter((g) => byBase[g.baseName] && g.packs.includes(byBase[g.baseName])).length;
}
