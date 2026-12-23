// The unfinished NEW restock order kept in this browser ("Buat PO" autosave),
// so leaving the page, a refresh or a closed tab does not cost the buyer a
// half-typed faktur (the old frontend's lib/restockDraft). Browser-only on
// purpose: nothing reaches the server until Simpan, which creates the order
// (a saved draft order is already editable from any PC). One kept form per
// USER: a shop PC is shared, and one buyer's half-entered invoice is not the
// next person's. A kept form is OFFERED when the form opens, never applied
// unasked. Pure apart from the Storage it is handed.

import { DEFAULT_PPN_RATE, type DiscountMode, type FormLine, type PoForm, type UnitOption } from "./lines";

const KEY_PREFIX = "justmart_v2_restock_draft:";
// Bump when PoForm / FormLine change shape: an older kept form is then dropped
// instead of filling the form with fields it no longer has.
const VERSION = 1;

export interface KeptPo {
  savedAt: number; // ms
  form: PoForm;
}

interface Stored {
  v: number;
  savedAt: number;
  form: PoForm;
}

export const draftKey = (userId: string) => KEY_PREFIX + userId;

// hasInput: the form holds something worth offering back (a warehouse alone
// is filled in by the page, so it does not count).
export function hasInput(f: PoForm): boolean {
  return (
    !!f.supplierId ||
    f.invoiceNo.trim() !== "" ||
    !!f.invoiceDate ||
    !!f.dueAt ||
    f.note.trim() !== "" ||
    f.lines.length > 0 ||
    (f.cartDiscount ?? 0) > 0 ||
    f.ppnEnabled
  );
}

// keepPo saves `form` for `userId`; an empty form removes the kept one.
export function keepPo(store: Storage, userId: string, form: PoForm, now = Date.now()): void {
  if (!userId) return;
  if (!hasInput(form)) {
    dropPo(store, userId);
    return;
  }
  const s: Stored = { v: VERSION, savedAt: now, form };
  try {
    store.setItem(draftKey(userId), JSON.stringify(s));
  } catch {
    // Storage full or disabled: keeping is best-effort, never an error.
  }
}

// keptPo is the kept form, or null. A malformed or older entry is removed so
// it cannot wedge every later visit.
export function keptPo(store: Storage, userId: string): KeptPo | null {
  if (!userId) return null;
  const raw = store.getItem(draftKey(userId));
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Stored;
    if (s.v !== VERSION || !s.form || !Array.isArray(s.form.lines)) throw new Error("stale");
    return hasInput(s.form) ? { savedAt: s.savedAt, form: s.form } : null;
  } catch {
    dropPo(store, userId);
    return null;
  }
}

export function dropPo(store: Storage, userId: string): void {
  if (userId) store.removeItem(draftKey(userId));
}

// ---- The old frontend's kept form ----
// v2.0.0 replaces the old screens (they stay at /lama as a fallback), and
// they kept an unfinished new order under their own key and shape. On the
// first visit to Buat PO after the switch, adoptOldDraft moves that form into
// this one's key, once, so a half-typed faktur is not lost at the update.
// The old key is removed whether it was taken or not: it is read once.

export const OLD_KEY_PREFIX = "justmart_restock_draft:";

// What the old lib/restockDraft wrote (v1): its Line with the units as
// protobuf JSON (factor an int64 string; false/0 fields left out).
interface OldUnit {
  id?: string;
  name?: string;
  factor?: string | number;
  isBase?: boolean;
}
interface OldLine {
  productId?: string;
  productName?: string;
  productSku?: string;
  manufacturerId?: string;
  approvedManufacturerIds?: string[];
  productUnitId?: string;
  units?: OldUnit[];
  orderedQty?: number;
  costPerItem?: number;
  discountType?: string;
  discountPerItem?: boolean;
  discountValue?: number;
}
interface OldStored {
  v?: number;
  savedAt?: number;
  seed?: {
    supplierId?: string;
    invoiceNo?: string;
    invoiceDate?: string;
    dueAt?: string;
    note?: string;
    lines?: OldLine[];
    cartDiscount?: number;
    ppnEnabled?: boolean;
    ppnRate?: number;
  };
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

function oldLine(l: OldLine, i: number): FormLine | null {
  if (!l || !str(l.productId)) return null;
  const units: UnitOption[] = (Array.isArray(l.units) ? l.units : [])
    .map((u) => ({ id: str(u?.id), name: str(u?.name), factor: Number(u?.factor ?? 1) || 1 }))
    .filter((u) => u.id !== "");
  const base = (Array.isArray(l.units) ? l.units : []).find((u) => u?.isBase === true) ?? undefined;
  const baseUnit = units.find((u) => u.id === str(base?.id)) ?? units.find((u) => u.factor === 1);
  const pct = l.discountType === "PERCENT";
  const mode: DiscountMode = l.discountPerItem ? (pct ? "PERCENT_ITEM" : "FIXED_ITEM") : pct ? "PERCENT" : "FIXED";
  const qty = num(l.orderedQty);
  return {
    key: i + 1,
    productId: str(l.productId),
    name: str(l.productName),
    sku: str(l.productSku),
    units,
    unitId: str(l.productUnitId) || baseUnit?.id || "",
    qty: qty > 0 ? String(qty) : "",
    price: num(l.costPerItem) > 0 ? num(l.costPerItem) : null,
    discountMode: mode,
    discount: num(l.discountValue) > 0 ? num(l.discountValue) : null,
    manufacturerId: str(l.manufacturerId),
    makers: Array.isArray(l.approvedManufacturerIds) ? l.approvedManufacturerIds.filter((m) => typeof m === "string") : [],
    // Stock hints were not kept by the old form; the line shows none.
    stock: 0,
    onOrder: 0,
    baseUnit: baseUnit?.name ?? "",
  };
}

// oldDraftForm turns the old form's stored value into this form, or null
// when it is not one (malformed, another version, empty).
export function oldDraftForm(raw: string, warehouseId: string): KeptPo | null {
  let s: OldStored;
  try {
    s = JSON.parse(raw) as OldStored;
  } catch {
    return null;
  }
  if (!s || s.v !== 1 || !s.seed || !Array.isArray(s.seed.lines)) return null;
  const seed = s.seed;
  const lines = (seed.lines ?? []).map(oldLine).filter((l): l is FormLine => l !== null);
  const form: PoForm = {
    supplierId: str(seed.supplierId),
    warehouseId,
    invoiceNo: str(seed.invoiceNo),
    invoiceDate: str(seed.invoiceDate),
    dueAt: str(seed.dueAt),
    note: str(seed.note),
    lines,
    cartDiscount: num(seed.cartDiscount) > 0 ? num(seed.cartDiscount) : null,
    ppnEnabled: seed.ppnEnabled === true,
    ppnRate: num(seed.ppnRate) > 0 ? num(seed.ppnRate) : DEFAULT_PPN_RATE,
  };
  return hasInput(form) ? { savedAt: num(s.savedAt) || Date.now(), form } : null;
}

// adoptOldDraft moves the old frontend's kept form for userId into this
// form's key, unless a newer form of this app's own is already kept. True
// when one was moved.
export function adoptOldDraft(store: Storage, userId: string, warehouseId: string): boolean {
  if (!userId) return false;
  const oldKey = OLD_KEY_PREFIX + userId;
  const raw = store.getItem(oldKey);
  if (raw === null) return false;
  store.removeItem(oldKey);
  const old = oldDraftForm(raw, warehouseId);
  if (!old) return false;
  const mine = keptPo(store, userId);
  if (mine && mine.savedAt >= old.savedAt) return false;
  keepPo(store, userId, old.form, old.savedAt);
  return true;
}
