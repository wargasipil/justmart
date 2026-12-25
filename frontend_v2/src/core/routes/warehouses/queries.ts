import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { productClient, settingsClient, stockTransferClient, userClient, warehouseClient } from "../../lib/clients";
import { warehouseCall } from "../../lib/warehouse";
import type { WarehouseForm } from "./model";

// The warehouse screens' server state. Lists start with "warehouses"; the
// figures with "warehouse-stats" (stock writes elsewhere refresh them too).

export const PAGE_SIZE = 40;

export interface ListOpts {
  includeInactive: boolean;
  query: string;
  page: number;
}

export const whKeys = {
  all: ["warehouses"] as const,
  list: (o: ListOpts) => ["warehouses", "list", o] as const,
  one: (id: string) => ["warehouses", "one", id] as const,
  users: (id: string) => ["warehouses", "users", id] as const,
  stats: (ids: readonly string[]) => ["warehouse-stats", ids] as const,
  products: (id: string, query: string, page: number) => ["products", "warehouse", id, query, page] as const,
  transfers: (id: string, page: number) => ["transfers", "warehouse", id, page] as const,
  threshold: ["settings", "lowStockThreshold"] as const,
  userSearch: (q: string) => ["warehouses", "userSearch", q] as const,
};

export function useWarehouseList(o: ListOpts) {
  return useQuery({
    queryKey: whKeys.list(o),
    queryFn: async () => {
      const res = await warehouseClient.listWarehouses({
        includeInactive: o.includeInactive,
        query: o.query,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.warehouses, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// One ListWarehouseStats call for the ids on screen.
export function useWarehouseStats(ids: readonly string[]) {
  const sorted = [...ids].sort();
  return useQuery({
    queryKey: whKeys.stats(sorted),
    queryFn: async () => (await warehouseClient.listWarehouseStats({ warehouseIds: sorted })).stats,
    enabled: sorted.length > 0,
  });
}

export function useWarehouse(id: string) {
  return useQuery({
    queryKey: whKeys.one(id),
    queryFn: async () => {
      const res = await warehouseClient.getWarehouse({ id });
      if (!res.warehouse) throw new Error("warehouse not found");
      return res.warehouse;
    },
    enabled: !!id,
  });
}

export function useWarehouseUsers(id: string) {
  return useQuery({
    queryKey: whKeys.users(id),
    queryFn: async () => (await warehouseClient.listWarehouseUsers({ warehouseId: id })).users,
    enabled: !!id,
  });
}

// The products of this warehouse with their ready stock HERE (X-Warehouse-Id
// = this warehouse), server paged and searched.
export function useWarehouseProducts(id: string, query: string, page: number) {
  return useQuery({
    queryKey: whKeys.products(id, query, page),
    queryFn: async () => {
      const res = await productClient.listProducts({ query, limit: PAGE_SIZE, offset: page * PAGE_SIZE }, warehouseCall(id));
      return { rows: res.products, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!id,
  });
}

// The shop's low-stock limit (the same rule as the warehouse figures).
export function useLowStockThreshold() {
  return useQuery({
    queryKey: whKeys.threshold,
    queryFn: async () => (await settingsClient.getSettings({})).settings?.lowStockThreshold ?? 0,
    staleTime: 5 * 60_000,
  });
}

// Transfers from or to this warehouse, newest first.
export function useWarehouseTransfers(id: string, page: number) {
  return useQuery({
    queryKey: whKeys.transfers(id, page),
    queryFn: async () => {
      const res = await stockTransferClient.listTransfers({ warehouseId: id, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: res.transfers, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!id,
  });
}

export function useUserSearch(query: string) {
  const q = query.trim();
  return useQuery({
    queryKey: whKeys.userSearch(q),
    queryFn: async () => (await userClient.searchUsers({ query: q, limit: 8 })).users,
    placeholderData: keepPreviousData,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  // "users" holds the per-person warehouse access of the users screens.
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: whKeys.all }),
      qc.invalidateQueries({ queryKey: ["warehouse-stats"] }),
      qc.invalidateQueries({ queryKey: ["users"] }),
    ]);
}

// Create / update: the dialog shows a field error (code taken), so no toast.
export function useCreateWarehouse() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (f: WarehouseForm) => (await warehouseClient.createWarehouse(f)).warehouse!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useUpdateWarehouse() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (f: Omit<WarehouseForm, "code"> & { id: string }) => (await warehouseClient.updateWarehouse(f)).warehouse!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// The writes below run inside the kit's confirm, which toasts a failure.
export function useArchiveWarehouse() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => warehouseClient.archiveWarehouse({ id }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// "Aktifkan lagi": an archived warehouse back in use (UnarchiveWarehouse).
export function useUnarchiveWarehouse() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => warehouseClient.unarchiveWarehouse({ id }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useSetMainWarehouse() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (warehouseId: string) => warehouseClient.setGlobalDefaultWarehouse({ warehouseId }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useGrantAccess() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (req: { userId: string; warehouseId: string; isDefault: boolean }) => warehouseClient.grantWarehouseAccess(req),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useRevokeAccess() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (req: { userId: string; warehouseId: string }) => warehouseClient.revokeWarehouseAccess(req),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Not inside a confirm: a refusal is the global toast.
export function useSetUserDefault() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (req: { userId: string; warehouseId: string }) => warehouseClient.setDefaultWarehouse(req),
    onSuccess: () => invalidate(),
  });
}
