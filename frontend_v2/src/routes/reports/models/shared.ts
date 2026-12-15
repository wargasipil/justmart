import type { Amounts, StatementColumn, StatementRow } from "@wargasipil/san-ui-kit";

// What every statement builder shares. A builder is a pure function: the API
// answer of each column (this period, then the previous one when compare is
// on) -> the kit's StatementModel. The API sends costs and money out as
// POSITIVE numbers; the builders negate them so the statement shows them in
// brackets.

export interface Column<D> {
  column: StatementColumn;
  data: D;
}

// Labels names the rows: `text` takes a key under v2.reports.* ("pl.cogs")
// with its values; `noted` adds a line's CaLK note number to its label
// ("Piutang usaha (Cat. 4)").
export interface Labels {
  text(key: string, vars?: Record<string, string | number>): string;
  noted(label: string, note: number): string;
}

// amt is an API amount as a number, negated when sign = -1 (never -0).
export const amt = (v: bigint | number, sign = 1) => sign * Number(v) || 0;

export const line = (id: string, label: string, values: Amounts): StatementRow => ({ kind: "line", id, label, values });

// nonZero: a line that shows only when some column has an amount.
export const nonZero = (values: Amounts) => values.some((v) => v !== null && v !== 0);

// keyed builds one line per key over the union of the keys in every column
// (in order of first appearance); a key missing from a column is null there.
export function keyed<D, I>(
  cols: readonly Column<D>[],
  items: (d: D) => readonly I[],
  keyOf: (i: I) => string,
  amountOf: (i: I) => number,
): { key: string; first: I; values: (number | null)[] }[] {
  const order: string[] = [];
  const firstOf = new Map<string, I>();
  const perCol = cols.map((c) => {
    const m = new Map<string, number>();
    for (const item of items(c.data)) {
      const k = keyOf(item);
      if (!firstOf.has(k)) {
        firstOf.set(k, item);
        order.push(k);
      }
      m.set(k, (m.get(k) ?? 0) + amountOf(item));
    }
    return m;
  });
  return order.map((key) => ({ key, first: firstOf.get(key)!, values: perCol.map((m) => m.get(key) ?? null) }));
}
