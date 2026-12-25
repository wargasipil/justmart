import type { Product, ProductUnit } from "@gen/inventory_iface/v1/product_pb";
import type { ProductPriceTier } from "@gen/inventory_iface/v1/product_price_tier_pb";
import type { StockLevel } from "@gen/inventory_iface/v1/stock_pb";
import { PaymentSource, type Sale, type SaleItem } from "@gen/pos_iface/v1/sale_pb";

// The cashier's rules as pure functions: the stock a product can sell, the
// search rows, bulk (grosir) hints, the quick cash amounts, the discount
// wire format and why a sale cannot be finished yet. The cart itself is the
// server's DRAFT sale (usePosCart); nothing here prices a sale, the server
// does, these only word and gate what the screen shows. Unit-tested.

// ----- stock -----

export interface ProductStock {
  // sellable: base units checkout can take from (the active warehouse).
  sellable: bigint;
  // expired: base units in lots past their date (never sold).
  expired: bigint;
}

// sumStockByProduct adds GetStockLevels' per-lot rows into per-product
// stock. Where the pack holds expired lots back (pharmacy and retail both,
// features.expiredLotsUnsellable) a lot whose expiry date is before today is
// not sellable (CompleteSale skips it and refuses a line only expired stock
// could cover), so it counts as expired. Same rule as the old cashier.
export function sumStockByProduct(levels: readonly StockLevel[], holdExpired: boolean, todayIso: string): Map<string, ProductStock> {
  const out = new Map<string, ProductStock>();
  for (const l of levels) {
    const cur = out.get(l.productId) ?? { sellable: 0n, expired: 0n };
    if (holdExpired && l.expiryDate !== "" && l.expiryDate < todayIso) {
      if (l.currentQuantity > 0n) cur.expired += l.currentQuantity;
    } else {
      cur.sellable += l.currentQuantity;
    }
    out.set(l.productId, cur);
  }
  return out;
}

// ----- search -----

// One sellable unit of one product is one search row, so a click adds that
// exact unit; `available` is how many of that unit the sellable base stock
// makes.
export interface UnitRow {
  product: Product;
  unit: ProductUnit;
  available: number;
  expired: number;
  // recipe: the product is made of recipe lines (the recipe engine, card R2).
  // It draws its ingredients, which may go minus, so it is never out of
  // stock itself: available is Infinity.
  recipe: boolean;
  // bulk: the cheapest bulk price below the unit's own price (a hint only; a
  // line's applied price always comes from the server).
  bulk: ProductPriceTier | null;
}

export const MAX_ROWS = 40;

export const tiersForUnit = (tiers: readonly ProductPriceTier[], unitId: string) =>
  tiers.filter((t) => t.productUnitId === unitId).sort((a, b) => a.minQty - b.minQty);

// bulkHint: the first rung of the unit's ladder that is cheaper than its price.
export function bulkHint(tiers: readonly ProductPriceTier[], unit: ProductUnit): ProductPriceTier | null {
  return tiersForUnit(tiers, unit.id).find((t) => t.price < unit.sellPrice) ?? null;
}

const norm = (s: string) => s.trim().toLowerCase();

// searchRows matches the name or SKU (substring, any case) over the active
// products; out-of-stock rows are dropped BEFORE the cap when hidden, so the
// list does not come up short.
export function searchRows(
  products: readonly Product[],
  stock: ReadonlyMap<string, ProductStock>,
  query: string,
  showOutOfStock: boolean,
  max = MAX_ROWS,
): UnitRow[] {
  const q = norm(query);
  const out: UnitRow[] = [];
  for (const p of products) {
    if (!p.active) continue;
    if (q && !p.name.toLowerCase().includes(q) && !p.sku.toLowerCase().includes(q)) continue;
    const s = stock.get(p.id);
    const base = p.hasRecipe ? Number.POSITIVE_INFINITY : Number(s?.sellable ?? 0n);
    const expiredBase = Number(s?.expired ?? 0n);
    for (const unit of p.units.filter((u) => u.sellable && u.active)) {
      const factor = Number(unit.factor) || 1;
      const available = Math.floor(base / factor);
      if (!showOutOfStock && available < 1) continue;
      out.push({ product: p, unit, available, expired: Math.floor(expiredBase / factor), bulk: bulkHint(p.priceTiers, unit), recipe: p.hasRecipe });
      if (out.length >= max) return out;
    }
  }
  return out;
}

// hiddenOutOfStock counts the products that match the query but are left out
// because none of their units has stock here (the list hides them while
// "Tampilkan stok habis" is off), so an empty list can say why.
export function hiddenOutOfStock(products: readonly Product[], stock: ReadonlyMap<string, ProductStock>, query: string): number {
  const ids = new Set<string>();
  for (const r of searchRows(products, stock, query, true, Number.POSITIVE_INFINITY)) {
    if (r.available < 1) ids.add(r.product.id);
  }
  for (const r of searchRows(products, stock, query, false, Number.POSITIVE_INFINITY)) ids.delete(r.product.id);
  return ids.size;
}

// linePrice says how a cart line's price is shown: the normal price struck
// through when a bulk (grosir) rung lowered it, and "Promo" when the
// product's automatic discount applies (grosir and the automatic discount
// never stack, so a grosir line's discount is the cashier's own).
export function linePrice(item: Pick<SaleItem, "tierMinQty" | "listPriceSnapshot" | "unitPriceSnapshot" | "lineDiscount" | "discountManual">): {
  struck: bigint | null;
  promo: boolean;
} {
  const grosir = item.tierMinQty > 0;
  return {
    struck: grosir && item.listPriceSnapshot > item.unitPriceSnapshot ? item.listPriceSnapshot : null,
    promo: !grosir && !item.discountManual && item.lineDiscount > 0n,
  };
}

// exactSku: a scanner types the SKU (the barcode in this shop) and Enter;
// matched over the WHOLE catalog so a hidden out-of-stock row still scans.
export function exactSku(products: readonly Product[], query: string): Product | null {
  const q = norm(query);
  if (!q) return null;
  return products.find((p) => p.active && p.sku.toLowerCase() === q) ?? null;
}

export const baseUnitOf = (p: Product) => p.units.find((u) => u.isBase) ?? p.units[0];

// ----- the catalog beyond what the till loaded -----

// CATALOG_LIMIT: how many products the till loads up front (the server's page
// cap). A shop with more (a pharmacy often has) gets a PARTIAL catalog: a scan
// or a search that the loaded part misses asks the server (useCatalogLookup)
// before it says "not found".
export const CATALOG_LIMIT = 1000;

// catalogIsPartial: the server may hold products the till did not load.
export const catalogIsPartial = (loaded: number) => loaded >= CATALOG_LIMIT;

// FOUND_CAP: how many products found on the server the till keeps beside the
// loaded catalog (the newest win).
export const FOUND_CAP = 200;

// keepFound adds products the server returned to those kept from earlier
// lookups: one entry per product, the newest copy first, at most cap.
export function keepFound(prev: readonly Product[], add: readonly Product[], cap = FOUND_CAP): Product[] {
  const out: Product[] = [];
  const seen = new Set<string>();
  for (const p of [...add, ...prev]) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
    if (out.length >= cap) break;
  }
  return out;
}

// mergeProducts: the loaded catalog plus the products found on the server
// that it does not hold, in catalog order then found order. The same product
// is never listed twice (the catalog's copy wins).
export function mergeProducts(catalog: readonly Product[], found: readonly Product[]): Product[] {
  if (found.length === 0) return catalog as Product[];
  const have = new Set(catalog.map((p) => p.id));
  const extra = found.filter((p) => !have.has(p.id));
  return extra.length === 0 ? (catalog as Product[]) : [...catalog, ...extra];
}

// ----- cart lines -----

// nudge: the bulk hint on a cart line ("1 lagi jadi Rp 30.000/strip"), when
// the next cheaper rung is at most two units away.
export function nudge(item: { productUnitId: string; qty: number; unitPriceSnapshot: bigint }, tiers: readonly ProductPriceTier[]): { more: number; price: bigint } | null {
  const next = tiersForUnit(tiers, item.productUnitId).find((t) => t.minQty > item.qty && t.price < item.unitPriceSnapshot);
  if (!next) return null;
  const more = next.minQty - item.qty;
  return more <= 2 ? { more, price: next.price } : null;
}

// rxMissingLines: the lines sold only with a prescription while none is
// attached (pharmacy mode).
export function rxMissingLines(sale: Pick<Sale, "items" | "prescriptionId"> | null, rxRequired: (productId: string) => boolean): string[] {
  if (!sale || sale.prescriptionId) return [];
  return sale.items.filter((i) => rxRequired(i.productId)).map((i) => i.id);
}

// ----- money -----

export type DiscountType = "FIXED" | "PERCENT";

// discountToWire: PERCENT in basis points, FIXED in whole rupiah.
export const discountToWire = (type: DiscountType, human: number) => (type === "PERCENT" ? Math.round(human * 100) : Math.round(human));
export const discountFromWire = (type: DiscountType, wire: number) => (type === "PERCENT" ? wire / 100 : wire);

// quickAmounts: the cash amounts offered under "Uang diterima": the next
// round amounts above the total (to 5.000, 10.000, 50.000, 100.000), three
// at most.
export function quickAmounts(total: number): number[] {
  if (total <= 0) return [];
  const out: number[] = [];
  for (const step of [5000, 10000, 50000, 100000]) {
    const v = Math.ceil((total + 1) / step) * step;
    if (v > total && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 3);
}

export type PayMode = "cash" | "nonCash";

export const sourceOf = (m: PayMode) => (m === "cash" ? PaymentSource.CASH : PaymentSource.NON_CASH);

export type FinishProblem = "empty" | "rx" | "credit" | "creditZero" | "short" | null;

export interface FinishState {
  sale: Pick<Sale, "items" | "total"> | null;
  rxMissing: number;
  pay: PayMode;
  paid: number | null;
  // credit: a Tempo sale; dueNow is then the down payment, creditOk its check.
  credit: boolean;
  creditOk: boolean;
  // creditZero: Tempo on a cart of Rp 0 (said apart from "credit": nothing
  // in the Tempo form is missing, the sale just cannot be owed).
  creditZero?: boolean;
  downPayment: number;
}

// dueNow: what the till takes now (the total, or a credit sale's down payment).
export const dueNow = (f: Pick<FinishState, "sale" | "credit" | "downPayment">) => (f.credit ? f.downPayment : Number(f.sale?.total ?? 0n));

// finishProblem says why the sale cannot be finished yet: no lines, a
// prescription medicine without a prescription, an incomplete Tempo form,
// or cash short of what is due now; null when it can.
export function finishProblem(f: FinishState): FinishProblem {
  if (!f.sale || f.sale.items.length === 0) return "empty";
  if (f.rxMissing > 0) return "rx";
  if (f.credit && f.creditZero) return "creditZero";
  if (f.credit && !f.creditOk) return "credit";
  if (f.pay === "cash" && (f.paid ?? 0) < dueNow(f)) return "short";
  return null;
}

// paidAmount: CompleteSale's paid_amount. Cash = what the customer handed
// over (the change is shown, not stored as paid); non-cash = exactly what is
// due now.
export function paidAmount(f: Pick<FinishState, "sale" | "pay" | "paid" | "credit" | "downPayment">): bigint {
  const due = dueNow(f);
  return BigInt(f.pay === "cash" ? Math.max(f.paid ?? 0, 0) : due);
}

export const changeDue = (f: Pick<FinishState, "sale" | "pay" | "paid" | "credit" | "downPayment">) =>
  f.pay === "cash" && f.paid !== null ? f.paid - dueNow(f) : 0;

// paymentPart: CompleteSale's payment source + paid_amount. A Tempo sale with
// no down payment (empty or 0) takes no money now: no payment source and
// nothing paid, whatever was typed under Tunai before switching to Tempo.
export function paymentPart(
  f: Pick<FinishState, "sale" | "pay" | "paid" | "credit"> & { downPayment: number | null },
): { source: PaymentSource; paid: bigint } {
  const down = f.downPayment ?? 0;
  if (f.credit && down === 0) return { source: PaymentSource.UNSPECIFIED, paid: 0n };
  return { source: sourceOf(f.pay), paid: paidAmount({ ...f, downPayment: down }) };
}
