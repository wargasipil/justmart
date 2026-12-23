import type { RowKey } from "@wargasipil/san-ui-kit";

// The products list's selection for "Cetak label (n)" (card CF3). The list is
// paged, searched and filtered on the server, so a page holds a slice of the
// catalog; the selection must outlive that slice: what was picked on page 1
// stays picked on page 2, after a search, after a filter. It keeps the
// picked products themselves (name, SKU, units, prices) so the label dialog
// needs no second fetch.
//
// The kit's DataTable is handed the WHOLE selection; it only reads and
// toggles the keys of the page it shows, and it "prunes" keys it cannot see.
// applyTableSelection takes from the table only what it can know (the page's
// keys) and keeps every other pick, so that prune is a no-op.

export type Picked<T> = ReadonlyMap<string, T>;

// selectionKeys is what the table is given (stable order: picking order).
export function selectionKeys<T>(picked: Picked<T>): string[] {
  return [...picked.keys()];
}

// applyTableSelection folds a selection the table reports into `picked`:
// rows of the current page are in or out as the table says; picks on other
// pages stay. Returns `picked` itself when nothing changed (so a prune of
// off-page keys does not re-render, and never loops).
export function applyTableSelection<T>(
  picked: Picked<T>,
  pageRows: readonly T[],
  keyOf: (row: T) => string,
  reported: readonly RowKey[],
): Picked<T> {
  const want = new Set(reported.map(String));
  let next: Map<string, T> | null = null;
  for (const row of pageRows) {
    const k = keyOf(row);
    const has = picked.has(k);
    if (want.has(k) && !has) {
      next ??= new Map(picked);
      next.set(k, row);
    } else if (!want.has(k) && has) {
      next ??= new Map(picked);
      next.delete(k);
    }
  }
  return next ?? picked;
}

// refreshPicked swaps in fresher copies of picked rows the server just sent
// (a price edited since it was picked prints the new price).
export function refreshPicked<T>(picked: Picked<T>, pageRows: readonly T[], keyOf: (row: T) => string): Picked<T> {
  let next: Map<string, T> | null = null;
  for (const row of pageRows) {
    const k = keyOf(row);
    if (picked.has(k) && picked.get(k) !== row) {
      next ??= new Map(picked);
      next.set(k, row);
    }
  }
  return next ?? picked;
}
