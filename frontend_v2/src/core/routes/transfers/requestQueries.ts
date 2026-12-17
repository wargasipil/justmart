import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { stockTransferClient, transferRequestClient } from "../../lib/clients";
import { periodWindow, type Period } from "./period";
import { PAGE_SIZE, useInvalidateStock } from "./queries";
import { type Quick, requestOfQuick, type RequestBody } from "./requests";

// Server state of the transfer REQUESTS. Keys start with "transfers" so a
// new transfer or request refreshes them with the rest of Pindah stok.

export interface RequestListOpts {
  // "" = every warehouse (all_warehouses), else from OR to it.
  warehouseId: string;
  quick: Quick;
  query: string;
  period: Period | null;
  page: number;
}

export interface RequestScopeOpts {
  warehouseId: string;
  query: string;
  period: Period | null;
}

export const requestKeys = {
  all: ["transfers", "requests"] as const,
  list: (o: RequestListOpts) => ["transfers", "requests", "list", o] as const,
  summary: (o: RequestScopeOpts) => ["transfers", "requests", "summary", o] as const,
  transfersTotal: (o: RequestScopeOpts) => ["transfers", "requests", "transfersTotal", o] as const,
  one: (id: string) => ["transfers", "requests", "one", id] as const,
};

export function useRequestList(o: RequestListOpts, enabled = true) {
  return useQuery({
    queryKey: requestKeys.list(o),
    queryFn: async () => {
      const res = await transferRequestClient.listTransferRequests({
        warehouseId: o.warehouseId,
        allWarehouses: !o.warehouseId,
        query: o.query,
        ...requestOfQuick(o.quick),
        ...periodWindow(o.period),
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.requests, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled,
  });
}

// The chips' counts: the requests per status and "Perlu persetujuan".
export function useRequestSummary(o: RequestScopeOpts) {
  return useQuery({
    queryKey: requestKeys.summary(o),
    queryFn: () =>
      transferRequestClient.getTransferRequestsSummary({
        warehouseId: o.warehouseId,
        allWarehouses: !o.warehouseId,
        query: o.query,
        ...periodWindow(o.period),
      }),
    placeholderData: keepPreviousData,
  });
}

// The finished transfers' count for the "Transfer" chip (managers only).
export function useTransfersTotal(o: RequestScopeOpts, enabled: boolean) {
  return useQuery({
    queryKey: requestKeys.transfersTotal(o),
    queryFn: async () =>
      (
        await stockTransferClient.listTransfers({
          warehouseId: o.warehouseId,
          allWarehouses: !o.warehouseId,
          query: o.query,
          ...periodWindow(o.period),
          limit: 1,
        })
      ).total,
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useRequest(id: string) {
  return useQuery({
    queryKey: requestKeys.one(id),
    queryFn: async () => {
      const res = await transferRequestClient.getTransferRequest({ id });
      if (!res.request) throw new Error("request not found");
      return res.request;
    },
    enabled: !!id,
  });
}

// Saving a request moves nothing, so only the request keys refresh.
export function useCreateRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: RequestBody) => (await transferRequestClient.createTransferRequest(body)).request!,
    onSuccess: () => qc.invalidateQueries({ queryKey: requestKeys.all }),
    meta: { silentError: true },
  });
}

// Approving moves stock: every stock-shaped key refreshes.
export function useApproveRequest() {
  const invalidate = useInvalidateStock();
  return useMutation({
    mutationFn: async (id: string) => await transferRequestClient.approveTransferRequest({ id }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useRejectRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: { id: string; reason: string }) => (await transferRequestClient.rejectTransferRequest(v)).request!,
    onSuccess: () => qc.invalidateQueries({ queryKey: requestKeys.all }),
    meta: { silentError: true },
  });
}

export function useCancelRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => (await transferRequestClient.cancelTransferRequest({ id })).request!,
    onSuccess: () => qc.invalidateQueries({ queryKey: requestKeys.all }),
    meta: { silentError: true },
  });
}
