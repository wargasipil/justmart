// The products list's view preferences, kept in this browser (as the old
// list kept them in its preferences store): which optional columns are
// hidden, and the pack each base unit's stock is shown in.

import type { StockUnitsByBase } from "./model/stockUnit";

export const optionalColumns = [
  "category",
  "unit",
  "stock",
  "onOrder",
  "price",
  "lastStocktake",
  "lastRestockPrice",
  "lastRestockQty",
  "lastRestockDiscount",
  "lastRestockCreated",
  "lastRestockArrived",
  "lastSupplier",
] as const;
export type OptionalColumn = (typeof optionalColumns)[number];

// The restock group (what was paid, to whom, when) starts hidden, as in the
// old list, to keep the table narrow; the rest show.
export const restockColumns: readonly OptionalColumn[] = [
  "lastRestockPrice",
  "lastRestockQty",
  "lastRestockDiscount",
  "lastRestockCreated",
  "lastRestockArrived",
  "lastSupplier",
];
export const defaultHidden: ReadonlySet<OptionalColumn> = new Set(restockColumns);

const COLUMNS_KEY = "justmart_v2_product_columns";
const UNITS_KEY = "justmart_v2_product_stock_units";

type Store = Pick<Storage, "getItem" | "setItem">;
const browser = (): Store | null => (typeof localStorage === "undefined" ? null : localStorage);

// readHidden: the saved hidden set (unknown names dropped), or the default.
export function readHidden(store: Store | null = browser()): Set<OptionalColumn> {
  try {
    const raw = store?.getItem(COLUMNS_KEY);
    if (!raw) return new Set(defaultHidden);
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return new Set(defaultHidden);
    return new Set(list.filter((c): c is OptionalColumn => (optionalColumns as readonly string[]).includes(c)));
  } catch {
    return new Set(defaultHidden);
  }
}

export function saveHidden(hidden: ReadonlySet<OptionalColumn>, store: Store | null = browser()) {
  store?.setItem(COLUMNS_KEY, JSON.stringify([...hidden]));
}

export function readStockUnits(store: Store | null = browser()): Record<string, string> {
  try {
    const raw = store?.getItem(UNITS_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter(([, p]) => typeof p === "string")) as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveStockUnits(byBase: StockUnitsByBase, store: Store | null = browser()) {
  const kept = Object.fromEntries(Object.entries(byBase).filter(([, p]) => p));
  store?.setItem(UNITS_KEY, JSON.stringify(kept));
}

// toggled: the hidden set with one column flipped.
export function toggled(hidden: ReadonlySet<OptionalColumn>, c: OptionalColumn): Set<OptionalColumn> {
  const next = new Set(hidden);
  if (next.has(c)) next.delete(c);
  else next.add(c);
  return next;
}
