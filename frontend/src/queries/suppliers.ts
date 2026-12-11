import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { supplierClient } from "../lib/clients";
import {
  ArchiveSupplierRequestSchema,
  CreateSupplierRequestSchema,
  UnarchiveSupplierRequestSchema,
  UpdateSupplierRequestSchema,
} from "../gen/inventory_iface/v1/supplier_pb";

import { ALL_LIMIT, DEFAULT_PAGE_SIZE, keepPageData } from "../lib/pagination";

export type SuppliersQueryOpts = {
  includeInactive?: boolean;
  query?: string;
  page?: number;
  pageSize?: number;
};

export const supplierKeys = {
  all: ["suppliers"] as const,
  list: (opts: Required<SuppliersQueryOpts>) =>
    [...supplierKeys.all, "list", opts] as const,
  one: (id: string) => [...supplierKeys.all, "one", id] as const,
  restocks: (id: string, query: string, page: number, pageSize: number) =>
    [...supplierKeys.all, "restocks", id, query, page, pageSize] as const,
  search: (query: string) => [...supplierKeys.all, "search", query] as const,
  // Paging is deliberately absent: the summary covers every matching supplier,
  // so paging through the table must not refetch it.
  summary: (opts: SuppliersSummaryOpts) => [...supplierKeys.all, "summary", opts] as const,
};

export type SuppliersSummaryOpts = Required<Omit<SuppliersQueryOpts, "page" | "pageSize">>;

/**
 * Total suppliers matching the active filters — the stat row above the list.
 *
 * Server-side aggregate on purpose: counting `useSuppliersQuery().rows` would
 * count ONE PAGE, so the figure would change as the user pages. Mirrors
 * useProductsSummaryQuery on /products.
 */
export function useSuppliersSummaryQuery(opts: Partial<SuppliersSummaryOpts> = {}) {
  const { includeInactive = false, query = "" } = opts;
  return useQuery({
    queryKey: supplierKeys.summary({ includeInactive, query }),
    queryFn: () => supplierClient.getSuppliersSummary({ includeInactive, query }),
  });
}

// Single supplier (detail page).
export function useSupplierQuery(id: string, enabled = true) {
  return useQuery({
    queryKey: supplierKeys.one(id),
    queryFn: async () => {
      const res = await supplierClient.getSupplier({ id });
      return res.supplier;
    },
    enabled: enabled && !!id,
  });
}

// Last restock of each product from this supplier in the active warehouse
// (newest first). Server-paginated; returns { rows, total }. Backs the supplier
// detail page. Warehouse-scoped via the X-Warehouse-Id header.
export function useSupplierRestocksQuery(
  supplierId: string,
  opts: { query?: string; page?: number; pageSize?: number; enabled?: boolean } = {},
) {
  const { query = "", page = 0, pageSize = DEFAULT_PAGE_SIZE, enabled = true } = opts;
  const q = useQuery({
    queryKey: supplierKeys.restocks(supplierId, query, page, pageSize),
    placeholderData: keepPageData(supplierKeys.restocks(supplierId, query, page, pageSize)),
    queryFn: async () => {
      const res = await supplierClient.listSupplierRestocks({
        supplierId,
        query,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.restocks, total: res.total };
    },
    enabled: enabled && !!supplierId,
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

// Server-paginated. Returns { rows, total }. For page-level name maps /
// preload selects pass { pageSize: ALL_LIMIT } or use useAllSuppliersQuery.
export function useSuppliersQuery(opts: SuppliersQueryOpts = {}) {
  const {
    includeInactive = false,
    query = "",
    page = 0,
    pageSize = DEFAULT_PAGE_SIZE,
  } = opts;
  const q = useQuery({
    queryKey: supplierKeys.list({ includeInactive, query, page, pageSize }),
    placeholderData: keepPageData(supplierKeys.list({ includeInactive, query, page, pageSize })),
    queryFn: async () => {
      const res = await supplierClient.listSuppliers({
        includeInactive,
        query,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.suppliers, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

export function useAllSuppliersQuery(includeInactive = false) {
  return useSuppliersQuery({ includeInactive, pageSize: ALL_LIMIT });
}

// Imperative search — call directly from <SearchableSelect loadOptions={...}>
// rather than via a hook (one call per debounced keystroke, no need to memoize
// in React Query). Returns the slice of matching suppliers (max 20).
export async function searchSuppliers(query: string) {
  const res = await supplierClient.searchSuppliers({ query, limit: 20 });
  return res.suppliers;
}

export function useCreateSupplierMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateSupplierRequestSchema>) =>
      supplierClient.createSupplier(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: supplierKeys.all }),
    // The form handles errors via useServerFormErrors (field-level + fallback).
    meta: { silentError: true },
  });
}

export function useUpdateSupplierMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdateSupplierRequestSchema>) =>
      supplierClient.updateSupplier(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: supplierKeys.all }),
    meta: { silentError: true },
  });
}

export function useArchiveSupplierMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ArchiveSupplierRequestSchema>) =>
      supplierClient.archiveSupplier(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}

// Restore an archived supplier to active. No silentError: a name-collision
// (supplier.name_taken) surfaces via the global translated toast — there's no
// form here to attach a field error to.
export function useUnarchiveSupplierMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UnarchiveSupplierRequestSchema>) =>
      supplierClient.unarchiveSupplier(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: supplierKeys.all }),
  });
}
