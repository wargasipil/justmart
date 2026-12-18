import { IngredientStatus } from "@gen/inventory_iface/v1/recipe_pb";

// The restaurant's recipe and Bahan baku screens as pure functions (card R2):
// stock in the recipe unit or its pack unit ("0,6 kg", "180 butir", "−4 pcs"),
// a latest purchase price per unit ("Rp 14/g", "Rp 14.000/kg"), the food cost
// against its target, the stock bar, and the selling days. Unit-tested.

export type Lang = "id" | "en";

const fmt = (lang: Lang, digits: number) =>
  new Intl.NumberFormat(lang === "en" ? "en" : "id", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

// money is whole rupiah with the currency, like the rest of the app.
export function money(n: number | bigint, lang: Lang): string {
  return new Intl.NumberFormat(lang === "en" ? "en" : "id", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(Number(n));
}

// signedNum prints a minus as the real minus sign ("−4"), as the mockups do.
function signedNum(v: number, lang: Lang, digits: number): string {
  const s = fmt(lang, digits).format(Math.abs(v));
  return v < 0 ? `\u2212${s}` : s;
}

export interface UnitInfo {
  unit: string; // base (recipe) unit
  packUnit: string; // largest unit, "" = base only
  packFactor: bigint | number;
}

// stockText: base units in the pack unit when there is one (up to two
// decimals: "0,6 kg", "4,2 kg"), else in the base unit ("180 butir").
export function stockText(base: bigint | number, u: UnitInfo, lang: Lang): string {
  const f = Number(u.packFactor);
  const v = Number(base);
  if (u.packUnit && f > 1) return `${signedNum(v / f, lang, 2)} ${u.packUnit}`;
  return `${signedNum(v, lang, 2)} ${u.unit}`;
}

// qtyText: a recipe amount in the recipe unit ("200 g", "1 butir").
export const qtyText = (base: bigint | number, unit: string, lang: Lang) => `${signedNum(Number(base), lang, 0)} ${unit}`;

// perUnitCost: the latest purchase price per base unit, num/den rupiah, as a
// number (14000/1000 = 14). 0 when unknown.
export const perUnit = (num: bigint | number, den: bigint | number) => (Number(den) > 0 ? Number(num) / Number(den) : 0);

// unitPriceText: "Rp 14/g"; a price under Rp 10 keeps one decimal ("Rp 2,5/ml")
// so a cheap ingredient never reads as free. "—" when unknown.
export function unitPriceText(num: bigint | number, den: bigint | number, unit: string, lang: Lang): string {
  const v = perUnit(num, den);
  if (v <= 0) return "—";
  const digits = v < 10 && !Number.isInteger(v) ? 1 : 0;
  const n = new Intl.NumberFormat(lang === "en" ? "en" : "id", { style: "currency", currency: "IDR", maximumFractionDigits: digits }).format(v);
  return `${n}/${unit}`;
}

// packPriceText: the same price per pack unit ("Rp 14.000/kg"), or per base
// unit when there is no pack.
export function packPriceText(num: bigint | number, den: bigint | number, u: UnitInfo, lang: Lang): string {
  const v = perUnit(num, den);
  if (v <= 0) return "—";
  const f = Number(u.packFactor);
  if (u.packUnit && f > 1) return `${money(Math.round(v * f), lang)}/${u.packUnit}`;
  return unitPriceText(num, den, u.unit, lang);
}

// percentText: basis points as a percent ("30%", "15,3%").
export const percentText = (bp: number, lang: Lang) => `${fmt(lang, 1).format(bp / 100)}%`;

export type Tone = "ok" | "warn" | "danger" | "neutral";

// foodCostTone: over the target is a warning; no price or no target is neutral.
export function foodCostTone(bp: number, targetBp: number, price: bigint | number): Tone {
  if (Number(price) <= 0) return "neutral";
  if (targetBp <= 0) return "neutral";
  return bp > targetBp ? "warn" : "ok";
}

export type StockLevel = "minus" | "low" | "ok";

export function stockLevel(stock: bigint | number, min: bigint | number): StockLevel {
  const s = Number(stock);
  const m = Number(min);
  if (s < 0) return "minus";
  if (m > 0 && s <= m) return "low";
  return "ok";
}

export const levelOf = (s: IngredientStatus): StockLevel =>
  s === IngredientStatus.MINUS ? "minus" : s === IngredientStatus.LOW ? "low" : "ok";

// barFill: how full the stock bar is, 0..1: the stock against twice its
// minimum (a minus or empty stock is empty; no minimum = full when in stock).
export function barFill(stock: bigint | number, min: bigint | number): number {
  const s = Number(stock);
  const m = Number(min);
  if (s <= 0) return 0;
  if (m <= 0) return 1;
  return Math.min(1, s / (m * 2));
}

// soldDelta: this period against the one before, in whole percent (null
// when there is nothing to compare with).
export function soldDelta(last: bigint | number, prev: bigint | number): number | null {
  const p = Number(prev);
  if (p <= 0) return null;
  return Math.round(((Number(last) - p) / p) * 100);
}

// Selling days: bit 0 = Monday .. bit 6 = Sunday; 0 = every day.
export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const ALL_DAYS = 0x7f;

export const daysOf = (mask: number): boolean[] => DAY_KEYS.map((_, i) => mask === 0 || (mask & (1 << i)) !== 0);

export function maskOf(days: readonly boolean[]): number {
  let m = 0;
  days.forEach((on, i) => {
    if (on) m |= 1 << i;
  });
  return m === ALL_DAYS ? 0 : m;
}

// clockOk: "" or "HH:MM".
export const clockOk = (s: string) => s === "" || /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

// avgDaily: base units used per day over 30 days.
export const avgDaily = (used30: bigint | number) => Number(used30) / 30;
