import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { productClient, userClient } from "../../lib/clients";
import { loadRows, loadSummary, METRIC, searchKeys } from "../../lib/metrics";
import { displayName } from "../../lib/roles";
import { bucketsOf, type Compared, type Grain, groupOf, spineOf, totalsOf } from "./model/figures";
import { dayCount, previousOf, type Range, scopeOf } from "./model/period";
import { productRowsOf, userRowsOf } from "./model/rows";

// The Analitik page's server state: the event-fed metrics of the sale and
// stock services (lib/metrics). Each view loads only while it is shown.

// MAX_ROWS caps the Produk and Pengguna tables: the top rows by value, ranked
// by the server; the rest of the page (search, sort, CSV) works on them.
export const MAX_ROWS = 1000;
const RESOLVE_MAX = 500;

const anaKey = (...parts: unknown[]) => ["analytics", ...parts];

// useCompared: the period's tiles and the period of the same length before.
export function useCompared(period: Range) {
  return useQuery({
    queryKey: anaKey("compared", period),
    queryFn: async (): Promise<Compared> => {
      const prev = previousOf(period);
      const [now, before] = await Promise.all([
        loadSummary([METRIC.sales, METRIC.items], scopeOf(period)),
        loadSummary([METRIC.sales, METRIC.items], scopeOf(prev)),
      ]);
      return {
        now: totalsOf(now.summary[METRIC.sales], now.summary[METRIC.items], dayCount(period)),
        before: totalsOf(before.summary[METRIC.sales], before.summary[METRIC.items], dayCount(prev)),
      };
    },
    placeholderData: keepPreviousData,
  });
}

// useDaily: the period cut into days, weeks or months.
export function useDaily(period: Range, grain: Grain, enabled: boolean) {
  return useQuery({
    queryKey: anaKey("daily", period, grain),
    queryFn: async () => {
      const spine = spineOf(period, grain);
      const res = await loadRows([METRIC.sales, METRIC.items], groupOf(grain), spine, scopeOf(period));
      return bucketsOf(spine, grain, period, res.cells[METRIC.sales] ?? {}, res.cells[METRIC.items] ?? {});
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
// their units, value, profit and stock at the period's end.
export function useProducts(period: Range, enabled: boolean) {
  return useQuery({
    queryKey: anaKey("products", period),
    queryFn: async () => {
      const scope = scopeOf(period);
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
      };
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}

// useUsers: the cashiers who sold in the period, with their sales, units,
// average sale and profit.
export function useUsers(period: Range, enabled: boolean) {
  return useQuery({
    queryKey: anaKey("users", period),
    queryFn: async () => {
      const scope = scopeOf(period);
      const { keys, truncated } = await searchKeys(METRIC.sales, "revenue", "user", scope, { max: MAX_ROWS });
      const [cells, users] = await Promise.all([
        loadRows([METRIC.sales, METRIC.items], "user", keys, scope),
        chunked(keys, async (ids) => (await userClient.resolveUsers({ ids })).users),
      ]);
      const names = new Map(users.map((u) => [u.id, displayName(u)]));
      return { rows: userRowsOf(keys, cells.cells[METRIC.sales] ?? {}, cells.cells[METRIC.items] ?? {}, names), truncated };
    },
    enabled,
    placeholderData: keepPreviousData,
  });
}
