// The products list's split view (list + one product side by side, desktop
// only): how wide each half is, kept per PC in this browser. The size is the
// user's own choice: it changes only when they drag the divider, never by
// itself (house rule for per-device choices).

export const SPLIT_KEY = "justmart_products_split";
// Each side keeps at least this share of the width (percent).
export const SPLIT_MIN = 35;
export const DEFAULT_SPLIT: readonly [number, number] = [50, 50];

type Store = Pick<Storage, "getItem" | "setItem">;
const browser = (): Store | null => (typeof localStorage === "undefined" ? null : localStorage);

// readSplit: the saved [list, panel] percentages, or 50/50 when nothing is
// saved or the saved value is broken (not two numbers, out of range).
export function readSplit(store: Store | null = browser()): [number, number] {
  try {
    const raw = store?.getItem(SPLIT_KEY);
    if (!raw) return [...DEFAULT_SPLIT];
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v) || v.length !== 2) return [...DEFAULT_SPLIT];
    const [a, b] = v as unknown[];
    if (typeof a !== "number" || typeof b !== "number" || !Number.isFinite(a) || !Number.isFinite(b)) return [...DEFAULT_SPLIT];
    if (a < SPLIT_MIN || b < SPLIT_MIN || Math.abs(a + b - 100) > 1) return [...DEFAULT_SPLIT];
    return [a, b];
  } catch {
    return [...DEFAULT_SPLIT];
  }
}

// saveSplit keeps a dragged size (rounded to a tenth of a percent).
export function saveSplit(size: readonly number[], store: Store | null = browser()) {
  if (size.length !== 2 || size.some((n) => !Number.isFinite(n))) return;
  store?.setItem(SPLIT_KEY, JSON.stringify(size.map((n) => Math.round(n * 10) / 10)));
}
