import type { ProductUnit } from "@gen/inventory_iface/v1/product_pb";

import i18n from "../../lib/i18n";

// How the product page shows money, counts, dates and per-unit cost. Same
// rules as the old frontend's lib/format.ts, lib/unitCost.ts and
// lib/pricing.ts (copied here; see the report: these belong in a shared lib).

const locale = () => (i18n.language?.toLowerCase().startsWith("en") ? "en" : "id");

// money is whole rupiah: "Rp 12.500" (id) / "IDR 12,500" (en).
export function money(n: number | bigint): string {
  return new Intl.NumberFormat(locale(), { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(
    Number(n),
  );
}

export function count(n: number | bigint): string {
  return new Intl.NumberFormat(locale(), { maximumFractionDigits: 0 }).format(Number(n));
}

// signed: "+3", "−2", "±0" (stock movements, stocktake variance).
export function signed(n: number | bigint): string {
  const v = Number(n);
  if (v === 0) return "±0";
  return v > 0 ? `+${count(v)}` : count(v);
}

// day formats a YYYY-MM-DD string; "" stays "".
export function day(ymd: string): string {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(new Date(y, m - 1, d));
}

// unixTime formats unix seconds as date + time; 0 = "".
export function unixTime(sec: number | bigint): string {
  const s = Number(sec);
  if (s <= 0) return "";
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(s * 1000));
}

// daysUntil counts whole days from today to a YYYY-MM-DD (negative = past).
export function daysUntil(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((Date.UTC(y, (m || 1) - 1, d || 1) - today) / 86_400_000);
}

// ExpiryLevel: 'urgent' under a month (or past), 'soon' under three months
// (kit guidelines "Detail pages" rule 6; the old ExpiryBadge used the same
// 30 / 90 day steps).
export type ExpiryLevel = "urgent" | "soon";
export function expiryLevel(days: number): ExpiryLevel | null {
  if (days <= 30) return "urgent";
  if (days <= 90) return "soon";
  return null;
}

// --- purchase cost per unit (old lib/unitCost.ts) ---

// costForUnit is the cost of ONE unit holding `unitFactor` base units: the
// base unit is the per-base cost, the pack the lot was bought in is its exact
// pack price, another pack is scaled from that pack price (half up), and a
// lot with no pack recorded falls back to per-base × factor.
export function costForUnit(costPrice: bigint, packPrice: bigint, packFactor: bigint, unitFactor: bigint): bigint {
  if (unitFactor <= 1n) return costPrice;
  if (packFactor > 0n && unitFactor === packFactor) return packPrice;
  if (packFactor > 0n) return (packPrice * unitFactor * 2n + packFactor) / (packFactor * 2n);
  return costPrice * unitFactor;
}

export function baseUnitsIn(u: ProductUnit): bigint {
  return u.isBase ? 1n : u.factor;
}

// costUnitsOf: the base unit first, then every active larger pack, smallest first.
export function costUnitsOf(units: readonly ProductUnit[]): ProductUnit[] {
  return units
    .filter((u) => u.active && (u.isBase || u.factor > 1n))
    .sort((a, b) => Number(baseUnitsIn(a) - baseUnitsIn(b)));
}

// margin of `sell` over `cost` as "Rp 5.000 (20%)"; "" when the cost is unknown.
export function marginText(sell: bigint, cost: bigint): string {
  if (cost <= 0n || sell <= 0n) return "";
  const value = sell - cost;
  const pct = (Number(value) / Number(sell)) * 100;
  return `${money(value)} (${pct.toFixed(0)}%)`;
}

// discountText renders a stored discount: PERCENT values are basis points.
export function discountText(type: string, value: bigint): string {
  if (value === 0n) return "";
  return type === "PERCENT" ? `${Number(value) / 100}%` : money(value);
}
