// The Kasir resto's pure logic (card R5, mockup resto_kasir_1): the menu grid's
// tiles and chips, the order types and the bill's payment. Unit-tested in
// model.test.ts (RESTO-68).
import type { Category } from "@gen/inventory_iface/v1/category_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";
import { OrderType, type Sale, TenderMethod } from "@gen/pos_iface/v1/sale_pb";

// ----- order types -----

export type OrderKind = "dineIn" | "takeaway" | "ojol";
export const ORDER_KINDS: readonly OrderKind[] = ["dineIn", "takeaway", "ojol"];

export const orderTypeOf = (k: OrderKind): OrderType =>
  k === "takeaway" ? OrderType.TAKEAWAY : k === "ojol" ? OrderType.OJOL : OrderType.DINE_IN;

// kindOf: an order with no type yet is taken as Makan di sini.
export const kindOf = (t: OrderType | undefined): OrderKind => (t === OrderType.TAKEAWAY ? "takeaway" : t === OrderType.OJOL ? "ojol" : "dineIn");

// nextKind: F3 steps through the types.
export const nextKind = (k: OrderKind): OrderKind => ORDER_KINDS[(ORDER_KINDS.indexOf(k) + 1) % ORDER_KINDS.length]!;

// ----- the menu grid -----

// Few: "Sisa N" shows from this many portions down.
export const FEW = 5;

export type TileState =
  // Habis: marked sold out by the staff; tapping it is refused.
  | { kind: "soldOut" }
  // Not sold at this hour / on this day (Ketersediaan).
  | { kind: "notNow" }
  // A dish whose ingredients make none: still sold (stock goes minus, decision 2).
  | { kind: "short" }
  // N portions left (1..FEW).
  | { kind: "few"; left: number }
  | { kind: "ok" };

export interface TileFacts {
  // The portions its ingredients still make (recipe items; undefined = no recipe).
  portions?: number;
  // A plain item's sellable stock in the till's warehouse.
  stock?: number;
  // Shop-local now (Ketersediaan).
  now: Date;
}

// inSellWindow mirrors the server's common.InSellWindow: sell_days bit 0 =
// Monday (0 = every day); sell_from / sell_until "HH:MM", the end exclusive,
// may pass midnight; an empty bound is open.
export function inSellWindow(p: Pick<Product, "sellDays" | "sellFrom" | "sellUntil">, now: Date): boolean {
  if ((p.sellDays & 0x7f) !== 0) {
    const bit = 1 << ((now.getDay() + 6) % 7);
    if ((p.sellDays & bit) === 0) return false;
  }
  const clock = (s: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(s);
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  };
  const from = clock(p.sellFrom);
  const until = clock(p.sellUntil);
  const cur = now.getHours() * 60 + now.getMinutes();
  if (from < 0 && until < 0) return true;
  if (from < 0) return cur < until;
  if (until < 0) return cur >= from;
  if (from <= until) return cur >= from && cur < until;
  return cur >= from || cur < until;
}

// tileState: what a menu tile says, the strongest first.
export function tileState(p: Pick<Product, "soldOut" | "sellDays" | "sellFrom" | "sellUntil" | "hasRecipe">, f: TileFacts): TileState {
  if (p.soldOut) return { kind: "soldOut" };
  if (!inSellWindow(p, f.now)) return { kind: "notNow" };
  const left = p.hasRecipe ? f.portions : f.stock;
  if (left === undefined) return { kind: "ok" };
  if (left <= 0) return p.hasRecipe ? { kind: "short" } : { kind: "soldOut" };
  if (left <= FEW) return { kind: "few", left };
  return { kind: "ok" };
}

// sellable: a tap adds the dish (Habis and out-of-hours are refused by the
// server too; a short recipe dish still sells).
export const sellable = (s: TileState) => s.kind !== "soldOut" && s.kind !== "notNow";

export interface Chip {
  value: string;
  label: string;
  count: number;
}
export const ALL = "all";
export const OTHER = "other";

// menuChips: Semua, then each category that has dishes (in the category
// list's order), then "Lainnya" for dishes with none. A sub-category counts
// toward its own chip; its group's dishes are the group's.
export function menuChips(products: readonly Pick<Product, "categoryId">[], categories: readonly Pick<Category, "id" | "name">[], allLabel: string, otherLabel: string): Chip[] {
  const counts = new Map<string, number>();
  for (const p of products) counts.set(p.categoryId || OTHER, (counts.get(p.categoryId || OTHER) ?? 0) + 1);
  const out: Chip[] = [{ value: ALL, label: allLabel, count: products.length }];
  for (const c of categories) {
    const n = counts.get(c.id);
    if (n) out.push({ value: c.id, label: c.name, count: n });
  }
  const known = new Set(categories.map((c) => c.id));
  const other = [...counts.entries()].filter(([k]) => k === OTHER || !known.has(k)).reduce((n, [, v]) => n + v, 0);
  if (other > 0) out.push({ value: OTHER, label: otherLabel, count: other });
  return out;
}

// filterMenu: the chip, then the search (name or SKU, any case, every word).
export function filterMenu<P extends Pick<Product, "categoryId" | "name" | "sku">>(products: readonly P[], chip: string, query: string, known: ReadonlySet<string>): P[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return products.filter((p) => {
    if (chip !== ALL) {
      const c = p.categoryId && known.has(p.categoryId) ? p.categoryId : OTHER;
      if (c !== chip) return false;
    }
    const hay = `${p.name} ${p.sku}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// inBill: how many of each dish the bill holds (the tile's blue count).
export function inBill(sale: Pick<Sale, "items"> | null): Map<string, number> {
  const out = new Map<string, number>();
  for (const it of sale?.items ?? []) out.set(it.productId, (out.get(it.productId) ?? 0) + it.qty);
  return out;
}

// ----- paying -----

export type Method = "cash" | "qris" | "card";
export const METHODS: readonly Method[] = ["cash", "qris", "card"];

export const methodOf = (m: Method): TenderMethod => (m === "cash" ? TenderMethod.CASH : m === "qris" ? TenderMethod.QRIS : TenderMethod.CARD);

export type PayProblem = "empty" | "short" | null;

// payProblem: why the bill cannot be paid yet. Cash needs at least the total
// handed over (nothing typed = not yet); QRIS and Kartu settle the total.
export function payProblem(total: number, items: number, method: Method, received: number | null): PayProblem {
  if (items === 0 || total <= 0) return "empty";
  if (method === "cash" && (received === null || received < total)) return "short";
  return null;
}

// changeOf: the change the cash gives (null = nothing typed or too little).
export const changeOf = (total: number, method: Method, received: number | null) =>
  method === "cash" && received !== null && received >= total ? received - total : null;

// tenderOf: CompleteSale's one tender for the bill.
export const tenderOf = (total: number, method: Method, received: number | null) => ({
  method: methodOf(method),
  amount: BigInt(total),
  received: BigInt(method === "cash" ? (received ?? total) : 0),
});

// itemCount: the dishes in the bill (portions, not lines).
export const itemCount = (sale: Pick<Sale, "items"> | null) => (sale?.items ?? []).reduce((n, i) => n + i.qty, 0);
