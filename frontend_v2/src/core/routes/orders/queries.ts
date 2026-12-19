import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { OrderType, SalePaymentStatus, SaleStatus } from "@gen/pos_iface/v1/sale_pb";

import { customerClient, saleClient, settingsClient, userClient } from "../../lib/clients";
import { printRequest } from "../../lib/printer";
import type { DayRange } from "../../lib/period";
import { type PeriodSel, QUICKS, type Quick, quickWindow, requestOfQuick } from "./model/orders";
import { tillShiftId } from "../shifts/queries";

// The Pesanan screens' server state; keys start with "orders". A refund or a
// payment also refreshes money (Kas & bank), stock and the customer pages.

export const PAGE_SIZE = 40;

// ChipRequest is what a pack's chip adds to the list's request (card R10: a
// restaurant's order type and its open orders).
export interface ChipRequest {
  orderType?: OrderType;
  openOrders?: boolean;
}

export interface Filter {
  period: PeriodSel;
  // range: the days of a custom period (null otherwise).
  range: DayRange | null;
  query: string;
  cashierId: string;
  // kind: the pack's second chip group (a restaurant's order type), {} = all.
  kind?: ChipRequest;
}

// Chip is one status chip: core's (Semua, Selesai, Belum lunas ...) or a
// pack's (a restaurant's Belum bayar), with the period window it lists under.
export interface Chip {
  value: string;
  window: Quick;
  request: ChipRequest & { status?: SaleStatus; paymentStatus?: SalePaymentStatus };
}

export const coreChip = (q: Quick): Chip => ({ value: q, window: q, request: requestOfQuick(q) });

export const orderKeys = {
  all: ["orders"] as const,
  list: (f: Filter, quick: string, page: number) => ["orders", "list", f, quick, page] as const,
  tiles: (f: Filter) => ["orders", "tiles", f] as const,
  counts: (f: Filter, chips: readonly string[]) => ["orders", "counts", f, chips] as const,
  kinds: (f: Filter, chip: string, kinds: readonly string[]) => ["orders", "kinds", f, chip, kinds] as const,
  one: (id: string) => ["orders", "one", id] as const,
  users: (ids: readonly string[]) => ["orders", "users", ids] as const,
  customer: (id: string) => ["orders", "customer", id] as const,
  refundWindow: ["orders", "refundWindow"] as const,
  cashiers: ["orders", "cashiers"] as const,
};

// requestOf: the ListSales / GetSalesSummary request a chip lists / counts
// under ("Belum lunas" over all time), with the kind chip's filter.
export const requestOf = (f: Filter, c: Chip) => ({
  ...quickWindow(c.window, f.period, f.range),
  query: f.query,
  cashierUserId: f.cashierId,
  ...c.request,
  ...(f.kind ?? {}),
});

export function useOrderList(f: Filter, chip: Chip, page: number) {
  return useQuery({
    queryKey: orderKeys.list(f, chip.value, page),
    queryFn: async () => {
      const res = await saleClient.listSales({ ...requestOf(f, chip), limit: PAGE_SIZE, offset: page * PAGE_SIZE });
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
    queryFn: () => saleClient.getSalesSummary(requestOf(f, coreChip("done"))),
    placeholderData: keepPreviousData,
  });
}

const countOf = async (req: ReturnType<typeof requestOf>) => Number((await saleClient.getSalesSummary(req)).saleCount);

// useChipCounts: each chip's count under the period, search, cashier and kind.
export function useChipCounts(f: Filter, chips: readonly Chip[] = QUICKS.map(coreChip)) {
  return useQuery({
    queryKey: orderKeys.counts(f, chips.map((c) => c.value)),
    queryFn: async () => {
      const entries = await Promise.all(chips.map(async (c) => [c.value, await countOf(requestOf(f, c))] as const));
      return Object.fromEntries(entries) as Record<string, number>;
    },
    placeholderData: keepPreviousData,
  });
}

// useKindCounts: each kind chip's count under the chosen status chip (a
// restaurant's Di sini / Bawa pulang / Ojol); none without kinds.
export function useKindCounts(f: Filter, chip: Chip, kinds: readonly { value: string; request: ChipRequest }[]) {
  return useQuery({
    queryKey: orderKeys.kinds({ ...f, kind: {} }, chip.value, kinds.map((k) => k.value)),
    queryFn: async () => {
      const entries = await Promise.all(kinds.map(async (k) => [k.value, await countOf(requestOf({ ...f, kind: k.request }, chip))] as const));
      return Object.fromEntries(entries) as Record<string, number>;
    },
    enabled: kinds.length > 0,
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
