import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { customerClient, saleClient, settingsClient, userClient } from "../../lib/clients";
import { printRequest } from "../../lib/printer";
import type { DayRange } from "../../lib/period";
import { type PeriodSel, QUICKS, type Quick, quickWindow, requestOfQuick } from "./model/orders";
import { tillShiftId } from "../shifts/queries";

// The Pesanan screens' server state; keys start with "orders". A refund or a
// payment also refreshes money (Kas & bank), stock and the customer pages.

export const PAGE_SIZE = 40;

export interface Filter {
  period: PeriodSel;
  // range: the days of a custom period (null otherwise).
  range: DayRange | null;
  query: string;
  cashierId: string;
}

export const orderKeys = {
  all: ["orders"] as const,
  list: (f: Filter, quick: Quick, page: number) => ["orders", "list", f, quick, page] as const,
  tiles: (f: Filter) => ["orders", "tiles", f] as const,
  counts: (f: Filter) => ["orders", "counts", f] as const,
  one: (id: string) => ["orders", "one", id] as const,
  users: (ids: readonly string[]) => ["orders", "users", ids] as const,
  customer: (id: string) => ["orders", "customer", id] as const,
  refundWindow: ["orders", "refundWindow"] as const,
  cashiers: ["orders", "cashiers"] as const,
};

// base: the request a chip lists / counts under ("Belum lunas" over all time).
export const base = (f: Filter, q: Quick) => ({ ...quickWindow(q, f.period, f.range), query: f.query, cashierUserId: f.cashierId });

export function useOrderList(f: Filter, quick: Quick, page: number) {
  return useQuery({
    queryKey: orderKeys.list(f, quick, page),
    queryFn: async () => {
      const res = await saleClient.listSales({ ...base(f, quick), ...requestOfQuick(quick), limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: res.sales, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// useTiles: the period's finished sales (count, revenue, items) for the four
// tiles; refunded and cancelled ones are not takings.
export function useTiles(f: Filter) {
  return useQuery({
    queryKey: orderKeys.tiles(f),
    queryFn: () => saleClient.getSalesSummary({ ...base(f, "done"), ...requestOfQuick("done") }),
    placeholderData: keepPreviousData,
  });
}

// useChipCounts: each chip's count under the period, search and cashier.
export function useChipCounts(f: Filter) {
  return useQuery({
    queryKey: orderKeys.counts(f),
    queryFn: async () => {
      const entries = await Promise.all(
        QUICKS.map(async (q) => [q, Number((await saleClient.getSalesSummary({ ...base(f, q), ...requestOfQuick(q) })).saleCount)] as const),
      );
      return Object.fromEntries(entries) as Record<Quick, number>;
    },
    placeholderData: keepPreviousData,
  });
}

export function useOrder(id: string) {
  return useQuery({
    queryKey: orderKeys.one(id),
    queryFn: async () => {
      const res = await saleClient.getSale({ id });
      if (!res.sale) throw new Error("sale not found");
      return res.sale;
    },
    enabled: !!id,
  });
}

// useUserNames: the cashiers' names (ResolveUsers is open to every role).
export function useUserNames(ids: readonly string[]) {
  const u = [...new Set(ids.filter(Boolean))].sort();
  return useQuery({
    queryKey: orderKeys.users(u),
    queryFn: async () => new Map((await userClient.resolveUsers({ ids: u })).users.map((x) => [x.id, x.name || x.email])),
    enabled: u.length > 0,
    staleTime: 60_000,
  });
}

export function useCustomer(id: string) {
  return useQuery({
    queryKey: orderKeys.customer(id),
    queryFn: async () => (await customerClient.getCustomer({ id })).customer ?? null,
    enabled: !!id,
    staleTime: 60_000,
  });
}

// useRefundWindow: Settings ▸ Umum's refund window in days (0 = no limit);
// GetSettings is the managers', the same roles that may refund.
export function useRefundWindow(enabled: boolean) {
  return useQuery({
    queryKey: orderKeys.refundWindow,
    queryFn: async () => (await settingsClient.getSettings({})).settings?.refundWindowDays ?? 7,
    enabled,
    staleTime: 5 * 60_000,
  });
}

// useCashiers: the users for the managers' cashier filter.
export function useCashiers(enabled: boolean) {
  return useQuery({
    queryKey: orderKeys.cashiers,
    queryFn: async () => (await userClient.listUsers({ limit: 200 })).users.filter((u) => u.active),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useInvalidateOrders() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: orderKeys.all }),
      qc.invalidateQueries({ queryKey: ["customers"] }),
      qc.invalidateQueries({ queryKey: ["credit"] }),
      qc.invalidateQueries({ queryKey: ["money"] }),
      qc.invalidateQueries({ queryKey: ["reports"] }),
      qc.invalidateQueries({ queryKey: ["products"] }),
      qc.invalidateQueries({ queryKey: ["stock"] }),
    ]);
}

export function useRefund() {
  const done = useInvalidateOrders();
  return useMutation({
    // The cash goes back out of this PC's drawer when its shift is open in
    // the sale's warehouse (Buka / Tutup kasir, card R4).
    mutationFn: async ({ warehouseId, ...v }: { saleId: string; reason: string; restock: boolean; warehouseId?: string }) =>
      (await saleClient.refundSale({ ...v, shiftId: warehouseId ? await tillShiftId(warehouseId) : "" })).sale,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function usePrintReceipt() {
  return useMutation({
    mutationFn: async (saleId: string) => saleClient.printReceipt(printRequest(saleId)),
    meta: { silentError: true },
  });
}
