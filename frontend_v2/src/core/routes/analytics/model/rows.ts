import { type SortState, type SortValue, sortRows, textMatch } from "@wargasipil/san-ui-kit";

import type { Body } from "../../../lib/metrics";

// The rows of the Produk and Pengguna tables for a period, their search and
// their sort (the phone's sort sheet uses the same values the column headers
// do). Built from the metrics' cells by key, and the names resolved by id.

// The stock of a product at the period's end: out (0 or less), a lot expiring
// within 30 days, at or under the low-stock threshold, or fine.
export type StockState = "ok" | "low" | "expiring" | "empty";

export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  // units sold, in the product's base unit
  qty: number;
  // value = item revenue (the service fee is the sale's, not a product's)
  value: number;
  profit: number;
  // margin is profit / value (0.16 for 16%).
  margin: number;
  stock: number;
  state: StockState;
}

export function stockState(units: number, expiring: number, threshold: number): StockState {
  if (units <= 0) return "empty";
  if (expiring > 0) return "expiring";
  if (units <= threshold) return "low";
  return "ok";
}

// productRowsOf: one row per ranked product (Product sales by PRODUCT) with
// its ready stock (Ready stock by PRODUCT). A key with no figures counts 0.
export function productRowsOf(
  keys: readonly string[],
  items: Readonly<Record<string, Body>>,
  stock: Readonly<Record<string, Body>>,
  refs: ReadonlyMap<string, { name: string; sku: string }>,
  threshold: number,
): ProductRow[] {
  return keys.map((id) => {
    const i = items[id] ?? {};
    const s = stock[id] ?? {};
    const value = i.itemRevenue ?? 0;
    const profit = i.grossProfit ?? 0;
    const units = s.units ?? 0;
    return {
      id,
      sku: refs.get(id)?.sku ?? "",
      name: refs.get(id)?.name ?? "—",
      qty: i.qtySold ?? 0,
      value,
      profit,
      margin: value === 0 ? 0 : profit / value,
      stock: units,
      state: stockState(units, s.expiringUnits ?? 0, threshold),
    };
  });
}

export interface UserRow {
  id: string;
  name: string;
  tx: number;
  sales: number;
  items: number;
  // avg is the sales of an average transaction.
  avg: number;
  profit: number;
  // refunds is the money refunded on the cashier's sales in the period.
  refunds: number;
}

// userRowsOf: one row per ranked cashier (Sales by USER) with the units they
// sold (Product sales by USER) and their refunds (Refunds by USER). With
// `lines` (a product filter) the sales and profit come from the product's
// lines and there is no transaction count (nor an average).
export function userRowsOf(
  keys: readonly string[],
  sales: Readonly<Record<string, Body>>,
  items: Readonly<Record<string, Body>>,
  names: ReadonlyMap<string, string>,
  refunds: Readonly<Record<string, Body>> = {},
  lines = false,
): UserRow[] {
  return keys.map((id) => {
    const s = sales[id] ?? {};
    const i = items[id] ?? {};
    const tx = lines ? 0 : (s.salesCount ?? 0);
    const revenue = lines ? (i.itemRevenue ?? 0) : (s.revenue ?? 0);
    return {
      id,
      name: names.get(id) ?? "—",
      tx,
      sales: revenue,
      items: i.qtySold ?? 0,
      avg: tx === 0 ? 0 : Math.round(revenue / tx),
      profit: lines ? (i.grossProfit ?? 0) : (s.profit ?? 0),
      refunds: refunds[id]?.refundAmount ?? 0,
    };
  });
}

const stateRank: Record<StockState, number> = { empty: 0, expiring: 1, low: 2, ok: 3 };

export type ProductKey = "name" | "qty" | "value" | "profit" | "margin" | "stock";

// productValue is what a product column sorts by (the stock column: what
// needs action first, then the number).
export function productValue(r: ProductRow, key: ProductKey): SortValue {
  if (key === "stock") return stateRank[r.state] * 1e9 + r.stock;
  return r[key];
}

export type UserKey = "name" | "tx" | "sales" | "items" | "avg" | "profit" | "refunds";


export const userValue = (r: UserRow, key: UserKey): SortValue => r[key];

export const searchProduct = textMatch<ProductRow>((r) => [r.name, r.sku]);
export const searchUser = textMatch<UserRow>((r) => [r.name]);

export function sortedRows<T, K extends string>(rows: readonly T[], sort: SortState<K> | null, value: (row: T, key: K) => SortValue): T[] {
  return sortRows(rows, sort, value);
}
