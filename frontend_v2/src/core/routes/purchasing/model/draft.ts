// The unfinished NEW restock order kept in this browser ("Buat PO" autosave),
// so leaving the page, a refresh or a closed tab does not cost the buyer a
// half-typed faktur (the old frontend's lib/restockDraft). Browser-only on
// purpose: nothing reaches the server until Simpan, which creates the order
// (a saved draft order is already editable from any PC). One kept form per
// USER: a shop PC is shared, and one buyer's half-entered invoice is not the
// next person's. A kept form is OFFERED when the form opens, never applied
// unasked. Pure apart from the Storage it is handed.

import type { PoForm } from "./lines";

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
