import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";

import {
  batchClient,
  manufacturerClient,
  productClient,
  stockClient,
  stocktakeClient,
  supplierClient,
  userClient,
  warehouseClient,
} from "../../lib/clients";
import { fetchAll } from "../../lib/fetchAll";
import { warehouseCall } from "../../lib/warehouse";
import { type Quick, quicks } from "./model/expiry";
import type { DayRange } from "../../lib/period";
import { type BatchDates, batchDateRequest } from "./model/batchDates";
import { filterType, type KindFilter, type PeriodSel, periodRange } from "./model/movements";

// The stock screens' server state. Every key starts with "stock" and carries
// the warehouse id ("" = the active one): the reads go out with that
// warehouse's X-Warehouse-Id (warehouseCall), never by switching the shared
// active warehouse.

const ALL_LIMIT = 1000;
const REF_STALE = 5 * 60_000;

export const stockKeys = { all: ["stock"] as const };

// The caller's warehouses (the toolbar picker), as the top bar lists them.
export function useMyWarehouses(enabled = true) {
  return useQuery({
    queryKey: ["stock", "myWarehouses"],
    queryFn: async () => {
      const res = await warehouseClient.listUserWarehouses({ userId: "", limit: ALL_LIMIT, offset: 0 });
      const byId = new Map(res.warehouses.map((w) => [w.id, w]));
      return res.memberships
        .map((m) => ({ warehouse: byId.get(m.warehouseId), isDefault: m.isDefault }))
        .filter((r) => r.warehouse && r.warehouse.active)
        .map((r) => ({ id: r.warehouse!.id, code: r.warehouse!.code, name: r.warehouse!.name, isDefault: r.isDefault }));
    },
    enabled,
    staleTime: REF_STALE,
  });
}

export interface BatchFilter {
  query: string;
  supplierId: string;
  manufacturerId: string;
  // dates: the date filter beside the expiry chips (received / expiry range).
  dates: BatchDates;
}

const batchReq = (f: BatchFilter, q: Quick) => ({
  query: f.query,
  supplierId: f.supplierId,
  manufacturerId: f.manufacturerId,
  onlyInStock: true,
  ...batchDateRequest(q, f.dates),
});

export function useBatches(wh: string, f: BatchFilter, quick: Quick, page: number, pageSize: number) {
  return useQuery({
    queryKey: ["stock", "batches", wh, f, quick, page, pageSize],
    queryFn: async () => {
      const res = await batchClient.listBatches(
        { ...batchReq(f, quick), sortBy: "expiry", limit: pageSize, offset: (page - 1) * pageSize },
        warehouseCall(wh),
      );
      return { rows: res.batches, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// The chip counts: one cheap request per chip (limit 1, read `total`), with
// the same search and filters as the list.
export function useQuickCounts(wh: string, f: BatchFilter): Partial<Record<Quick, number>> {
  const res = useQueries({
    queries: quicks.map((q) => ({
      queryKey: ["stock", "batchCount", wh, f, q],
      queryFn: async () => (await batchClient.listBatches({ ...batchReq(f, q), limit: 1 }, warehouseCall(wh))).total,
    })),
  });
  return Object.fromEntries(quicks.map((q, i) => [q, res[i]?.data])) as Partial<Record<Quick, number>>;
}

// Names by id for one page of rows (never a full preload).
function useRefs<T extends { id: string }>(name: string, ids: readonly string[], load: (ids: string[]) => Promise<T[]>) {
  const unique = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: ["stock", "refs", name, unique],
    queryFn: async () => new Map((await load(unique)).map((r) => [r.id, r])),
    enabled: unique.length > 0,
    staleTime: REF_STALE,
    placeholderData: keepPreviousData,
  }).data;
}

export const useProductRefs = (ids: readonly string[]) =>
  useRefs("products", ids, async (x) => (await productClient.resolveProducts({ ids: x })).products);
export const useSupplierRefs = (ids: readonly string[]) =>
  useRefs("suppliers", ids, async (x) => (await supplierClient.resolveSuppliers({ ids: x })).suppliers);
export const useManufacturerRefs = (ids: readonly string[]) =>
  useRefs("manufacturers", ids, async (x) => (await manufacturerClient.resolveManufacturers({ ids: x })).manufacturers);
export const useUserRefs = (ids: readonly string[]) =>
  useRefs("users", ids, async (x) => (await userClient.resolveUsers({ ids: x })).users);

// Supplier / pabrik choices for the filter (the first 100 by name; a shop
// with more types a search instead).
export function useFilterChoices(enabled: boolean) {
  return useQuery({
    queryKey: ["stock", "filterChoices"],
    queryFn: async () => {
      const [s, m] = await Promise.all([
        supplierClient.listSuppliers({ limit: 100, offset: 0 }),
        manufacturerClient.listManufacturers({ limit: 100, offset: 0 }),
      ]);
      return {
        suppliers: s.suppliers.map((x) => ({ value: x.id, label: x.name })),
        manufacturers: m.manufacturers.map((x) => ({ value: x.id, label: x.name })),
      };
    },
    enabled,
    staleTime: REF_STALE,
  });
}

export interface MovementFilter {
  query: string;
  kind: KindFilter | null;
  period: PeriodSel;
  // range: the days of a custom period (null otherwise).
  range: DayRange | null;
}

export function useMovements(wh: string, f: MovementFilter, page: number, pageSize: number) {
  return useQuery({
    queryKey: ["stock", "movements", wh, f, page, pageSize],
    queryFn: async () => {
      const res = await stockClient.listMovements(
        {
          warehouseId: wh,
          query: f.query,
          type: filterType(f.kind),
          ...periodRange(f.period, undefined, f.range),
          limit: pageSize,
          offset: (page - 1) * pageSize,
        },
        warehouseCall(wh),
      );
      return { rows: res.movements, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// fetchMovementsForExport: every movement the list shows under this filter
// (all pages), for Ekspor CSV.
export function fetchMovementsForExport(wh: string, f: MovementFilter) {
  return fetchAll(async (limit, offset) => {
    const res = await stockClient.listMovements(
      { warehouseId: wh, query: f.query, type: filterType(f.kind), ...periodRange(f.period, undefined, f.range), limit, offset },
      warehouseCall(wh),
    );
    return { rows: res.movements, total: res.total };
  });
}

export function useStocktakes(wh: string, status: string, page: number, pageSize: number) {
  return useQuery({
    queryKey: ["stock", "stocktakes", wh, status, page, pageSize],
    queryFn: async () => {
      const res = await stocktakeClient.listStocktakes(
        { status, limit: pageSize, offset: (page - 1) * pageSize },
        warehouseCall(wh),
      );
      return { rows: res.sessions, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// The status chips' counts (every session of the warehouse).
export function useStocktakeSummary(wh: string) {
  return useQuery({
    queryKey: ["stock", "stocktakeSummary", wh],
    queryFn: () => stocktakeClient.getStocktakeSummary({}, warehouseCall(wh)),
  });
}

// The open DRAFT of a warehouse (there is at most one).
export async function openDraft(wh: string) {
  const res = await stocktakeClient.listStocktakes({ status: "DRAFT", limit: 1, offset: 0 }, warehouseCall(wh));
  return res.sessions[0];
}

export function useStocktake(id: string) {
  return useQuery({
    queryKey: ["stock", "stocktake", id],
    queryFn: async () => {
      const res = await stocktakeClient.getStocktake({ id });
      if (!res.session) throw new Error("stocktake not found");
      return { session: res.session, lines: res.lines };
    },
    enabled: !!id,
  });
}
