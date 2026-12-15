// Per-device cashier state that survives a page change. Same keys and format
// as the old frontend, so a till moving between the two keeps its cart and
// preferences.

// The in-progress DRAFT cart, kept across Kasir -> Resep baru -> Kasir;
// without it leaving the cashier discards the draft.
const POS_DRAFT_KEY = "justmart_pos_draft";
// The prescription-only product whose add waits for a prescription, added
// once the new prescription is attached on return.
const POS_DEFERRED_KEY = "justmart_pos_deferred";
// Whether the search lists products with no stock here (dimmed). On by
// default so a cashier can still confirm a product exists.
const POS_SHOW_OOS_KEY = "justmart_pos_show_oos";

export type DeferredAdd = { productId: string; unitId: string };

export function saveResepRoundTrip(saleId: string | null, deferred: DeferredAdd | null) {
  if (saleId) localStorage.setItem(POS_DRAFT_KEY, saleId);
  if (deferred) localStorage.setItem(POS_DEFERRED_KEY, JSON.stringify(deferred));
  else localStorage.removeItem(POS_DEFERRED_KEY);
}

// takeResepRoundTrip reads back and clears what saveResepRoundTrip stored;
// always clears, so a bad value cannot wedge every later visit.
export function takeResepRoundTrip(): { saleId: string; deferred: DeferredAdd | null } {
  const saleId = localStorage.getItem(POS_DRAFT_KEY) ?? "";
  const raw = localStorage.getItem(POS_DEFERRED_KEY);
  localStorage.removeItem(POS_DRAFT_KEY);
  localStorage.removeItem(POS_DEFERRED_KEY);
  let deferred: DeferredAdd | null = null;
  if (raw) {
    try {
      const v = JSON.parse(raw) as Partial<DeferredAdd>;
      if (typeof v.productId === "string") deferred = { productId: v.productId, unitId: typeof v.unitId === "string" ? v.unitId : "" };
    } catch {
      /* malformed: treat as absent */
    }
  }
  return { saleId, deferred };
}

export const loadShowOutOfStock = () => localStorage.getItem(POS_SHOW_OOS_KEY) !== "0";
export const saveShowOutOfStock = (show: boolean) => localStorage.setItem(POS_SHOW_OOS_KEY, show ? "1" : "0");
