import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { batchClient, productClient, stockTransferClient, userClient, warehouseClient } from "../../lib/clients";
import { fetchAll } from "../../lib/fetchAll";
import { warehouseCall } from "../../lib/warehouse";
import type { Lot } from "./fefo";
import type { TransferRequest } from "./form";
import { periodWindow, type Period } from "./period";

// The transfer screens' server state. Lists start with "transfers"; a new
// transfer changes stock everywhere, so it refreshes every stock-shaped key.

export const PAGE_SIZE = 40;
const ALL_LIMIT = 1000;

export interface TransferListOpts {
  // "" = every warehouse (ListTransfers all_warehouses), else from OR to it.
  warehouseId: string;
  query: string;
  period: Period | null;
  page: number;
}

export const transferKeys = {
  all: ["transfers"] as const,
  list: (o: TransferListOpts) => ["transfers", "list", o] as const,
  one: (id: string) => ["transfers", "one", id] as const,
  lots: (from: string, productId: string) => ["transfers", "lots", from, productId] as const,
  search: (from: string, query: string) => ["transfers", "search", from, query] as const,
  warehouses: ["warehouses", "all"] as const,
  users: (ids: readonly string[]) => ["transfers", "users", ids] as const,
};

export function useTransferList(o: TransferListOpts, enabled = true) {
  return useQuery({
    queryKey: transferKeys.list(o),
    queryFn: async () => {
      const res = await stockTransferClient.listTransfers({
        warehouseId: o.warehouseId,
        allWarehouses: !o.warehouseId,
        query: o.query,
        ...periodWindow(o.period),
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.transfers, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

// fetchTransfersForExport: every transfer the list shows under this filter
// (all pages), with their lines, plus who recorded each, for Ekspor CSV.
export async function fetchTransfersForExport(o: Omit<TransferListOpts, "page">) {
  const all = await fetchAll(async (limit, offset) => {
    const res = await stockTransferClient.listTransfers({
      warehouseId: o.warehouseId,
      allWarehouses: !o.warehouseId,
      query: o.query,
      ...periodWindow(o.period),
      withLines: true,
      limit,
      offset,
    });
    return { rows: res.transfers, total: res.total };
  });
  const ids = [...new Set(all.rows.map((r) => r.createdBy).filter(Boolean))].sort();
  const names = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 500) {
    const res = await userClient.resolveUsers({ ids: ids.slice(i, i + 500) });
    for (const u of res.users) names.set(u.id, u.name || u.email.split("@")[0] || u.email);
  }
  return { ...all, names };
}

export function useTransfer(id: string) {
  return useQuery({
    queryKey: transferKeys.one(id),
    queryFn: async () => {
      const res = await stockTransferClient.getTransfer({ id });
      if (!res.transfer) throw new Error("transfer not found");
      return res.transfer;
    },
    enabled: !!id,
  });
}

// Every warehouse (active ones; a shop has a handful): the From / To pickers,
// the list's warehouse filter.
export function useAllWarehouses() {
  return useQuery({
    queryKey: transferKeys.warehouses,
    queryFn: async () => (await warehouseClient.listWarehouses({ limit: ALL_LIMIT })).warehouses,
    staleTime: 60_000,
  });
}

// Who recorded each transfer of a page (created_by is a user id).
export function useUserNames(ids: readonly string[]) {
  const unique = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: transferKeys.users(unique),
    queryFn: async () => {
      const res = await userClient.resolveUsers({ ids: unique });
      return new Map(res.users.map((u) => [u.id, u.name || u.email.split("@")[0] || u.email]));
    },
    enabled: unique.length > 0,
    staleTime: 5 * 60_000,
  });
}

// Products of the SOURCE warehouse for the form's search: ready stock is the
// source's (X-Warehouse-Id = from); only those with stock there.
export function useSourceProducts(from: string | null, query: string) {
  const q = query.trim();
  return useQuery({
    queryKey: transferKeys.search(from ?? "", q),
    queryFn: async () => {
      const res = await productClient.listProducts({ query: q, limit: 8 }, warehouseCall(from ?? undefined));
      return res.products.filter((p) => p.readyStock > 0n);
    },
    enabled: !!from && q !== "",
    placeholderData: keepPreviousData,
  });
}

// A product's in-stock lots in the source, for FEFO (fefo.ts).
export function useSourceLots(from: string | null, productId: string) {
  return useQuery({
    queryKey: transferKeys.lots(from ?? "", productId),
    queryFn: async (): Promise<Lot[]> => {
      const res = await batchClient.listBatches({ productId, onlyInStock: true, limit: ALL_LIMIT }, warehouseCall(from ?? undefined));
      return res.batches.map((b) => ({ id: b.id, batchNumber: b.batchNumber, expiry: b.expiryDate, qty: Number(b.currentQuantity) }));
    },
    enabled: !!from && !!productId,
    staleTime: 0,
  });
}

// Every stock-shaped key: transfers, warehouses and their figures, batches,
// movements, stock, stock counts, products (ready stock) and product pages.
const STOCK_KEYS = new Set(["transfers", "warehouses", "warehouse-stats", "batches", "movements", "stock", "stocktake", "products", "productDetail"]);

export function useInvalidateStock() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ predicate: (q) => STOCK_KEYS.has(String(q.queryKey[0])) });
}

// CreateTransfer: the form shows a refusal itself.
export function useCreateTransfer() {
  const invalidate = useInvalidateStock();
  return useMutation({
    mutationFn: async (req: TransferRequest) => (await stockTransferClient.createTransfer(req)).transfer!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}
