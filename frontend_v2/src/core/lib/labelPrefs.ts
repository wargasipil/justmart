// What the label dialogs remember in this browser (card CF3): the last code
// (barcode or QR) and the last destination (thermal printer or A4 sheet), so
// a shop that labels with QR on sticker paper does not pick them every time.
// Only frontend_v2 reads this key.

import type { LabelMode } from "./labelSheet";

export type LabelDestination = "thermal" | "sheet";

export interface LabelPrefs {
  mode: LabelMode;
  destination: LabelDestination;
}

export const LABEL_PREFS_KEY = "justmart_v2_label_prefs";
export const defaultLabelPrefs: LabelPrefs = { mode: "barcode", destination: "thermal" };

type Store = Pick<Storage, "getItem" | "setItem">;
const browser = (): Store | null => (typeof localStorage === "undefined" ? null : localStorage);

// readLabelPrefs never throws: a missing or broken value is the default.
export function readLabelPrefs(store: Store | null = browser()): LabelPrefs {
  try {
    const raw = JSON.parse(store?.getItem(LABEL_PREFS_KEY) ?? "null") as Partial<LabelPrefs> | null;
    return {
      mode: raw?.mode === "qr" ? "qr" : "barcode",
      destination: raw?.destination === "sheet" ? "sheet" : "thermal",
    };
  } catch {
    return { ...defaultLabelPrefs };
  }
}

export function saveLabelPrefs(p: LabelPrefs, store: Store | null = browser()): void {
  try {
    store?.setItem(LABEL_PREFS_KEY, JSON.stringify(p));
  } catch {
    // private mode / full storage: the choice is just not remembered
  }
}
