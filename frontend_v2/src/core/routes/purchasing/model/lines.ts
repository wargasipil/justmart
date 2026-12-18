// The restock order form ("Buat PO" / "Ubah PO"): its lines, the price each
// starts with, the totals the server will compute, its checks and the request
// it sends. Pure: no React, no i18n. Money is whole rupiah (numbers here,
// bigint on the wire).
//
// The line math mirrors the server (and the old frontend's lib/purchaseLine):
// a line is qty x price per CHOSEN unit (pack_cost_price), minus its discount;
// the order is the lines' sum, minus the cart discount, plus PPN on what is
// left. Quantities on the wire are in the chosen unit; the server keeps base
// units (qty x factor).

import { netUnitCost } from "./doc";

export interface UnitOption {
  id: string;
  name: string;
  factor: number; // base units in one of it
}

export interface UnitLike {
  id: string;
  name: string;
  factor: bigint;
  isBase: boolean;
  active: boolean;
  purchasable: boolean;
  sortOrder: number;
}

// The discount of a line: none, an amount (whole line or each item) or a
// percent (whole line or each item), as Justmart's restock form has them.
export type DiscountMode = "FIXED" | "PERCENT" | "FIXED_ITEM" | "PERCENT_ITEM";
export const DISCOUNT_MODES: readonly DiscountMode[] = ["FIXED", "PERCENT", "FIXED_ITEM", "PERCENT_ITEM"];

export interface FormLine {
  key: number;
  productId: string;
  name: string;
  sku: string;
  units: UnitOption[];
  unitId: string;
  qty: string; // as typed, in the chosen unit
  price: number | null; // per chosen unit, before the discount
  discountMode: DiscountMode;
  discount: number | null; // FIXED*: rupiah; PERCENT*: percent (12.5)
  manufacturerId: string; // the pabrik this line comes from ("" = not recorded)
  makers: string[]; // the product's approved pabrik
  stock: number; // ready stock in the warehouse, base units (a hint)
  onOrder: number; // already on open orders, base units (a hint)
  baseUnit: string;
}

export interface PoForm {
  supplierId: string;
  warehouseId: string;
  invoiceNo: string;
  invoiceDate: string; // YYYY-MM-DD or ""
  dueAt: string; // YYYY-MM-DD or ""
  note: string;
  lines: FormLine[];
  cartDiscount: number | null;
  ppnEnabled: boolean;
  ppnRate: number;
}

export const DEFAULT_PPN_RATE = 11;

export const newForm = (supplierId = "", warehouseId = ""): PoForm => ({
  supplierId,
  warehouseId,
  invoiceNo: "",
  invoiceDate: "",
  dueAt: "",
  note: "",
  lines: [],
  cartDiscount: null,
  ppnEnabled: false,
  ppnRate: DEFAULT_PPN_RATE,
});

// buyUnits: a product's active purchasable units (all active ones when none
// is marked purchasable), in the product's order.
export function buyUnits(units: readonly UnitLike[]): UnitOption[] {
  const active = units.filter((u) => u.active).sort((a, b) => a.sortOrder - b.sortOrder);
  const buy = active.filter((u) => u.purchasable);
  return (buy.length > 0 ? buy : active).map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor) || 1 }));
}

// The agreed prices of the chosen supplier, by product + unit.
export type Agreed = ReadonlyMap<string, number>;
export const agreedKey = (productId: string, unitId: string) => `${productId}|${unitId}`;

// A product as the form adds it (the fields the server's Product carries).
export interface ProductLike {
  id: string;
  name: string;
  sku: string;
  unit: string; // base unit name
  units: readonly UnitLike[];
  readyStock: bigint;
  onOrderStock: bigint;
  lastRestockPrice: bigint; // net, per base unit
  manufacturerId: string;
  manufacturerIds: readonly string[];
  // The product's own stock minimum (base units, 0/absent = none): it
  // replaces the shop-wide threshold for the restock suggestion.
  minStock?: bigint;
}

export const factorOf = (l: Pick<FormLine, "units" | "unitId">) => l.units.find((u) => u.id === l.unitId)?.factor ?? 1;

// startPrice: the price agreed with the supplier for that unit, else the last
// price paid (per base) times the unit's size, else none.
export function startPrice(agreed: Agreed, productId: string, unit: UnitOption | undefined, lastPerBase: number): number | null {
  if (!unit) return null;
  const a = agreed.get(agreedKey(productId, unit.id));
  if (a !== undefined) return a;
  return lastPerBase > 0 ? lastPerBase * unit.factor : null;
}

const nextKey = (f: PoForm) => Math.max(0, ...f.lines.map((l) => l.key)) + 1;

// addProduct adds a product, or more of it when it is on the form already (a
// scanner read twice). baseQty (optional) is how much to order in base units;
// it is turned into whole chosen units (rounded up).
export function addProduct(f: PoForm, p: ProductLike, agreed: Agreed, baseQty?: number): PoForm {
  const there = f.lines.find((l) => l.productId === p.id);
  if (there) {
    const more = baseQty ? Math.ceil(baseQty / factorOf(there)) : 1;
    const n = (Number(there.qty) || 0) + more;
    return { ...f, lines: f.lines.map((l) => (l === there ? { ...l, qty: String(n) } : l)) };
  }
  const units = buyUnits(p.units);
  // The unit the supplier agreed a price for comes first (the agreement says
  // how this supplier sells it), else the base unit.
  const unit = units.find((u) => agreed.has(agreedKey(p.id, u.id))) ?? units.find((u) => u.factor === 1) ?? units[0];
  const qty = baseQty && unit ? Math.max(1, Math.ceil(baseQty / unit.factor)) : 1;
  const line: FormLine = {
    key: nextKey(f),
    productId: p.id,
    name: p.name,
    sku: p.sku,
    units,
    unitId: unit?.id ?? "",
    qty: String(qty),
    price: startPrice(agreed, p.id, unit, Number(p.lastRestockPrice)),
    discountMode: "FIXED",
    discount: null,
    manufacturerId: p.manufacturerId,
    makers: [...p.manufacturerIds],
    stock: Number(p.readyStock),
    onOrder: Number(p.onOrderStock),
    baseUnit: p.unit,
  };
  return { ...f, lines: [...f.lines, line] };
}

export const setLine = (f: PoForm, key: number, change: Partial<FormLine>): PoForm => ({
  ...f,
  lines: f.lines.map((l) => (l.key === key ? { ...l, ...change } : l)),
});

export const removeLine = (f: PoForm, key: number): PoForm => ({ ...f, lines: f.lines.filter((l) => l.key !== key) });

// setUnit changes a line's unit; a price that came from the agreement or the
// last buy follows the unit, a typed one is scaled by the units' sizes.
export function setUnit(f: PoForm, key: number, unitId: string, agreed: Agreed): PoForm {
  const l = f.lines.find((x) => x.key === key);
  const unit = l?.units.find((u) => u.id === unitId);
  if (!l || !unit) return f;
  const a = agreed.get(agreedKey(l.productId, unitId));
  const price = a !== undefined ? a : l.price === null ? null : Math.round((l.price / factorOf(l)) * unit.factor);
  return setLine(f, key, { unitId, price });
}

// setSupplier changes the supplier; lines whose price is the old supplier's
// agreed price take the new supplier's (or keep the price when it has none).
export function setSupplier(f: PoForm, supplierId: string, oldAgreed: Agreed, newAgreed: Agreed): PoForm {
  const lines = f.lines.map((l) => {
    const k = agreedKey(l.productId, l.unitId);
    const was = oldAgreed.get(k);
    const now = newAgreed.get(k);
    if (now !== undefined && (l.price === null || l.price === was)) return { ...l, price: now };
    return l;
  });
  return { ...f, supplierId, lines };
}

// applyAgreed fills the price of lines that have none from the agreements
// (they arrive after the supplier is picked).
export function applyAgreed(f: PoForm, agreed: Agreed): PoForm {
  let changed = false;
  const lines = f.lines.map((l) => {
    const a = agreed.get(agreedKey(l.productId, l.unitId));
    if (l.price === null && a !== undefined) {
      changed = true;
      return { ...l, price: a };
    }
    return l;
  });
  return changed ? { ...f, lines } : f;
}

export const qtyOf = (l: Pick<FormLine, "qty">) => (/^\d+$/.test(l.qty.trim()) ? Number(l.qty) : 0);

const isPercent = (m: DiscountMode) => m === "PERCENT" || m === "PERCENT_ITEM";
const perItem = (m: DiscountMode) => m === "FIXED_ITEM" || m === "PERCENT_ITEM";

export const lineGross = (l: FormLine) => qtyOf(l) * Math.round(l.price ?? 0);

// lineDiscount is the server's rule: a percent in basis points rounded half
// up, per item when asked, never more than the line.
export function lineDiscount(l: FormLine): number {
  const gross = lineGross(l);
  const qty = qtyOf(l);
  const pct = isPercent(l.discountMode);
  const val = pct ? Math.round((l.discount ?? 0) * 100) : Math.round(l.discount ?? 0);
  let disc: number;
  if (perItem(l.discountMode) && qty > 0) {
    const each = Math.floor(gross / qty);
    let d = pct ? Math.floor((each * val + 5000) / 10000) : val;
    if (d > each) d = each;
    disc = d * qty;
  } else if (!pct) {
    disc = val;
  } else {
    disc = Math.floor((gross * val + 5000) / 10000);
  }
  return Math.max(0, Math.min(disc, gross));
}

export const lineNet = (l: FormLine) => lineGross(l) - lineDiscount(l);

export interface Totals {
  subtotal: number;
  cartDiscount: number;
  ppn: number;
  total: number;
}

export function totalsOf(f: PoForm): Totals {
  const subtotal = f.lines.reduce((s, l) => s + lineNet(l), 0);
  const cartDiscount = Math.max(0, Math.min(Math.round(f.cartDiscount ?? 0), subtotal));
  const rate = Math.max(0, Math.min(100, f.ppnRate || 0));
  const ppn = f.ppnEnabled ? Math.round(((subtotal - cartDiscount) * rate) / 100) : 0;
  return { subtotal, cartDiscount, ppn, total: subtotal - cartDiscount + ppn };
}

// overAgreed is the agreed price a line is above (per chosen unit), or null.
export function overAgreed(agreed: Agreed, l: FormLine): number | null {
  const a = agreed.get(agreedKey(l.productId, l.unitId));
  return a !== undefined && l.price !== null && l.price > a ? a : null;
}

export interface LineErrors {
  qty?: boolean;
  price?: boolean;
  discount?: boolean;
}

export interface PoErrors {
  supplier?: boolean;
  warehouse?: boolean;
  dueBeforeInvoice?: boolean;
  noLines?: boolean;
  ppnRate?: boolean;
  lines: Record<number, LineErrors>;
}

// checkForm: a supplier, a warehouse, at least one line, each a whole quantity
// from 1 with a price (0 allowed: a free sample) and a discount no bigger than
// the line (a percent up to 100); a due day not before the invoice day; a PPN
// rate from 0 to 100.
export function checkForm(f: PoForm): PoErrors {
  const e: PoErrors = { lines: {} };
  if (!f.supplierId) e.supplier = true;
  if (!f.warehouseId) e.warehouse = true;
  if (f.lines.length === 0) e.noLines = true;
  if (f.invoiceDate && f.dueAt && f.dueAt < f.invoiceDate) e.dueBeforeInvoice = true;
  if (f.ppnEnabled && !(f.ppnRate >= 0 && f.ppnRate <= 100)) e.ppnRate = true;
  for (const l of f.lines) {
    const le: LineErrors = {};
    if (qtyOf(l) < 1) le.qty = true;
    if (l.price === null || l.price < 0) le.price = true;
    const d = l.discount ?? 0;
    if (d < 0 || (isPercent(l.discountMode) && d > 100)) le.discount = true;
    if (le.qty || le.price || le.discount) e.lines[l.key] = le;
  }
  return e;
}

export const headErrors = (e: PoErrors) => [e.supplier, e.warehouse, e.dueBeforeInvoice].filter(Boolean).length;
export const lineErrorCount = (e: PoErrors) =>
  (e.noLines ? 1 : 0) + Object.values(e.lines).reduce((n, l) => n + (l.qty ? 1 : 0) + (l.price ? 1 : 0) + (l.discount ? 1 : 0), 0);
export const errorCount = (e: PoErrors) => headErrors(e) + lineErrorCount(e) + (e.ppnRate ? 1 : 0);

// requestOf is the body both CreatePurchaseOrder and UpdatePurchaseOrder take
// (the supplier is added on create; the server keeps it on update).
export function requestOf(f: PoForm) {
  const t = totalsOf(f);
  return {
    invoiceNo: f.invoiceNo.trim(),
    invoiceDate: f.invoiceDate,
    dueAt: f.dueAt,
    note: f.note.trim(),
    cartDiscount: BigInt(t.cartDiscount),
    ppnEnabled: f.ppnEnabled,
    ppnRate: f.ppnEnabled ? Math.round(f.ppnRate) : 0,
    items: f.lines.map((l) => {
      const pack = Math.round(l.price ?? 0);
      return {
        productId: l.productId,
        productUnitId: l.unitId,
        manufacturerId: l.manufacturerId,
        orderedQty: qtyOf(l),
        packCostPrice: BigInt(pack),
        unitCostPrice: BigInt(Math.round(pack / factorOf(l))),
        discountType: isPercent(l.discountMode) ? "PERCENT" : "FIXED",
        discountPerItem: perItem(l.discountMode),
        discountValue: BigInt(isPercent(l.discountMode) ? Math.round((l.discount ?? 0) * 100) : Math.round(l.discount ?? 0)),
      };
    }),
  };
}

// An existing order's line (PurchaseOrderItem fields), for Edit / Duplicate.
export interface ItemLike {
  productId: string;
  productName: string;
  productSku: string;
  productUnitId: string;
  orderedQty: number; // base units
  unitFactor: bigint;
  unitCostPrice: bigint; // per base
  packCostPrice: bigint; // per chosen unit (0 on old orders)
  discountType: string;
  discountValue: bigint;
  discountPerItem: boolean;
  manufacturerId: string;
}

export interface OrderLike {
  supplierId: string;
  warehouseId: string;
  invoiceNo: string;
  invoiceDate: string;
  dueAt: string;
  note: string;
  cartDiscount: bigint;
  ppnEnabled: boolean;
  ppnRate: number;
  items: readonly ItemLike[];
}

// formOf fills the form from an order: to edit a draft (everything as it
// is), or to order the same again (copy: no invoice, no due day). products
// carries each line's current units and stock (a line whose product is gone
// keeps the order's own unit).
export function formOf(o: OrderLike, products: ReadonlyMap<string, ProductLike>, copy: boolean): PoForm {
  const lines = o.items.map((it, i): FormLine => {
    const p = products.get(it.productId);
    const factor = Number(it.unitFactor) || 1;
    let units = p ? buyUnits(p.units) : [];
    if (it.productUnitId && !units.some((u) => u.id === it.productUnitId)) {
      units = [...units, { id: it.productUnitId, name: "", factor }];
    }
    const pct = it.discountType === "PERCENT";
    const mode: DiscountMode = it.discountPerItem ? (pct ? "PERCENT_ITEM" : "FIXED_ITEM") : pct ? "PERCENT" : "FIXED";
    const unitId = it.productUnitId || units.find((u) => u.factor === 1)?.id || "";
    return {
      key: i + 1,
      productId: it.productId,
      name: p?.name ?? it.productName,
      sku: p?.sku ?? it.productSku,
      units,
      unitId,
      qty: String(Math.round(it.orderedQty / factor)),
      price: it.packCostPrice > 0n ? Number(it.packCostPrice) : Number(it.unitCostPrice) * factor,
      discountMode: mode,
      discount: it.discountValue === 0n ? null : pct ? Number(it.discountValue) / 100 : Number(it.discountValue),
      manufacturerId: it.manufacturerId,
      makers: p ? [...p.manufacturerIds] : [],
      stock: p ? Number(p.readyStock) : 0,
      onOrder: p ? Number(p.onOrderStock) : 0,
      baseUnit: p?.unit ?? "",
    };
  });
  return {
    supplierId: o.supplierId,
    warehouseId: o.warehouseId,
    invoiceNo: copy ? "" : o.invoiceNo,
    invoiceDate: copy ? "" : o.invoiceDate,
    dueAt: copy ? "" : o.dueAt,
    note: copy ? "" : o.note,
    lines,
    cartDiscount: o.cartDiscount > 0n ? Number(o.cartDiscount) : null,
    ppnEnabled: o.ppnEnabled,
    ppnRate: o.ppnEnabled && o.ppnRate > 0 ? o.ppnRate : DEFAULT_PPN_RATE,
  };
}

// "Saran restok" (new): the products under the shop's low-stock threshold in
// the warehouse, with enough to reach twice the threshold. Stock already on an
// open order counts as coming; a product it covers is left out.
export interface Suggestion {
  product: ProductLike;
  baseQty: number;
}

export function suggestionsOf(products: readonly ProductLike[], threshold: number): Suggestion[] {
  const out: Suggestion[] = [];
  for (const p of products) {
    const min = Number(p.minStock ?? 0n);
    const target = Math.max(1, min > 0 ? min : threshold) * 2;
    const have = Number(p.readyStock) + Number(p.onOrderStock);
    if (have >= target) continue;
    out.push({ product: p, baseQty: Math.max(1, target - have) });
  }
  return out;
}

// fillSuggestions adds the suggested products that are not on the form yet.
export function fillSuggestions(f: PoForm, s: readonly Suggestion[], agreed: Agreed): PoForm {
  return s
    .filter((x) => !f.lines.some((l) => l.productId === x.product.id))
    .reduce((acc, x) => addProduct(acc, x.product, agreed, x.baseQty), f);
}

// lineBaseCost is the "Harga / satuan dasar" of a form line: what one base
// unit costs after the line's discount, PPN included when it is on (the cost
// the received lot will carry; see netUnitCost). Null until it has a price.
export function lineBaseCost(l: FormLine, ppnRate: number): number | null {
  if (l.price === null) return null;
  const f = factorOf(l);
  return netUnitCost(lineNet(l), qtyOf(l) * f, ppnRate, Math.round(l.price / f));
}
