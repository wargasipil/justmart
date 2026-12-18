import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { customerClient, productClient, userClient } from "../../lib/clients";
import { loadRows, loadSummary, METRIC, searchKeys } from "../../lib/metrics";
import { displayName } from "../../lib/roles";
import { bucketsOf, type Compared, type Grain, groupOf, spineOf, totalsOf } from "./model/figures";
import { dayCount, previousOf, type Range, scopeOf } from "./model/period";
import { type AnaFilters, basisOf, filterScope, noFilters, type Basis } from "./model/filters";
import { type ProductRow, productRowsOf, userRowsOf } from "./model/rows";


// The Analitik page's server state: the event-fed metrics of the sale and
// stock services (lib/metrics). Each view loads only while it is shown.

// MAX_ROWS caps the Produk and Pengguna tables: the top rows by value, ranked
// by the server; the rest of the page (search, sort, CSV) works on them.
export const MAX_ROWS = 1000;
const RESOLVE_MAX = 500;

const anaKey = (...parts: unknown[]) => ["analytics", ...parts];

// headlineMetrics are the metrics the tiles and the Harian rows read under
// the filters: Sales (not with a product: Product sales answer then),
// Product sales (not with a customer: it cannot be narrowed by one) and
// Refunds (not with a product).
function headlineMetrics(b: Basis): string[] {
  return [...(b.lines ? [] : [METRIC.sales]), ...(b.units || b.lines ? [METRIC.items] : []), ...(b.refunds ? [METRIC.refunds] : [])];
}

// useCompared: the period's tiles and the period of the same length before.
export function useCompared(period: Range, f: AnaFilters = noFilters) {
  return useQuery({
    queryKey: anaKey("compared", period, f),
    queryFn: async (): Promise<Compared> => {
      const prev = previousOf(period);
      const b = basisOf(f);
      const ids = headlineMetrics(b);
      const [now, before] = await Promise.all([
        loadSummary(ids, filterScope(scopeOf(period), f)),
        loadSummary(ids, filterScope(scopeOf(prev), f)),
      ]);
      const read = (h: typeof now, days: number) =>
        totalsOf(h.summary[METRIC.sales], h.summary[METRIC.items], days, h.summary[METRIC.refunds], b.lines);
      return { now: read(now, dayCount(period)), before: read(before, dayCount(prev)) };
    },
    placeholderData: keepPreviousData,
  });
}

// useDaily: the period cut into days, weeks or months.
export function useDaily(period: Range, grain: Grain, enabled: boolean, f: AnaFilters = noFilters) {
  return useQuery({
    queryKey: anaKey("daily", period, grain, f),
    queryFn: async () => {
      const spine = spineOf(period, grain);
      const b = basisOf(f);
      const scope = filterScope(scopeOf(period), f);
      const ids = headlineMetrics(b);
      const res = await loadRows(ids, groupOf(grain), spine, scope);
      return bucketsOf(spine, grain, period, res.cells[METRIC.sales] ?? {}, res.cells[METRIC.items] ?? {}, res.cells[METRIC.refunds] ?? {}, b.lines);
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

async function chunked<T>(ids: readonly string[], load: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const parts: Promise<T[]>[] = [];
  for (let i = 0; i < ids.length; i += RESOLVE_MAX) parts.push(load(ids.slice(i, i + RESOLVE_MAX)));
  return (await Promise.all(parts)).flat();
}

// useProducts: the products sold in the period (top MAX_ROWS by value), with
// their units, value, profit and stock at the period's end. Product sales
// cannot be narrowed by a customer: with one set the view answers nothing
// (`unavailable`) and the page says why.
export function useProducts(period: Range, enabled: boolean, f: AnaFilters = noFilters) {
  return useQuery({
    queryKey: anaKey("products", period, f),
    queryFn: async () => {
      if (!basisOf(f).products) return { rows: [] as ProductRow[], truncated: false, unavailable: true };
      const scope = filterScope(scopeOf(period), f);
      const { keys, truncated } = await searchKeys(METRIC.items, "item_revenue", "product", scope, { max: MAX_ROWS });
      const [items, stock, refs, low] = await Promise.all([
        loadRows([METRIC.items], "product", keys, scope),
        loadRows([METRIC.stock], "product", keys, scope),
        chunked(keys, async (ids) => (await productClient.resolveProducts({ ids })).products),
        productClient.listLowStock({ limit: 1 }),
      ]);
      const byId = new Map(refs.map((p) => [p.id, { name: p.name, sku: p.sku }]));
      return {
        rows: productRowsOf(keys, items.cells[METRIC.items] ?? {}, stock.cells[METRIC.stock] ?? {}, byId, low.threshold),
        truncated,
        unavailable: false,
      };
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

// useUsers: the cashiers who sold in the period, with their sales, units,
// average sale, profit and refunds. With a product the cashiers are ranked
// by that product's lines.
export function useUsers(period: Range, enabled: boolean, f: AnaFilters = noFilters) {
  return useQuery({
    queryKey: anaKey("users", period, f),
    queryFn: async () => {
      const b = basisOf(f);
      const scope = filterScope(scopeOf(period), f);
      const { keys, truncated } = b.lines
        ? await searchKeys(METRIC.items, "item_revenue", "user", scope, { max: MAX_ROWS })
        : await searchKeys(METRIC.sales, "revenue", "user", scope, { max: MAX_ROWS });
      const [cells, users] = await Promise.all([
        loadRows(headlineMetrics(b), "user", keys, scope),
        chunked(keys, async (ids) => (await userClient.resolveUsers({ ids })).users),
      ]);
      const names = new Map(users.map((u) => [u.id, displayName(u)]));
      const c = cells.cells;
      return { rows: userRowsOf(keys, c[METRIC.sales] ?? {}, c[METRIC.items] ?? {}, names, c[METRIC.refunds] ?? {}, b.lines), truncated };
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

export interface Pick {
  id: string;
  name: string;
  // sub is a second word for the pick list (the SKU).
  sub?: string;
}

export type PickKind = "product" | "customer";

// searchPicks: the filter's pick list, searched on the server (8 matches).
export async function searchPicks(kind: PickKind, query: string): Promise<Pick[]> {
  if (kind === "product") {
    const res = await productClient.searchProducts({ query, limit: 8 });
    return res.products.map((p) => ({ id: p.id, name: p.name, sub: p.sku }));
  }
  const res = await customerClient.searchCustomers({ query, limit: 8 });
  return res.customers.map((c) => ({ id: c.id, name: c.name, sub: c.phone }));
}

export function usePickSearch(kind: PickKind, query: string) {
  return useQuery({
    queryKey: anaKey("pick", kind, query),
    queryFn: () => searchPicks(kind, query),
    enabled: query !== "",
    staleTime: 30_000,
  });
}

// useFilterNames: the names of the cashier, product and customer the
// filters name (the chips and the filter's chosen rows).
export function useFilterNames(f: AnaFilters) {
  return useQuery({
    queryKey: anaKey("filterNames", f),
    queryFn: async () => {
      const [u, p, c] = await Promise.all([
        f.user ? userClient.resolveUsers({ ids: [f.user] }) : undefined,
        f.product ? productClient.resolveProducts({ ids: [f.product] }) : undefined,
        f.customer ? customerClient.resolveCustomers({ ids: [f.customer] }) : undefined,
      ]);
      const user = u?.users[0];
      return {
        user: user ? displayName(user) : "",
        product: p?.products[0]?.name ?? "",
        customer: c?.customers[0]?.name ?? "",
      };
    },
    enabled: !!(f.user || f.product || f.customer),
    staleTime: 60_000,
  });
}
