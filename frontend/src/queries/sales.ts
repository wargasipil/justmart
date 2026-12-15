import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { saleClient } from "../lib/clients";
import {
  AddItemRequestSchema,
  AttachPrescriptionRequestSchema,
  ClearLineDiscountRequestSchema,
  CompleteSaleRequestSchema,
  DetachPrescriptionRequestSchema,
  GetSalesSummaryRequestSchema,
  ListSalesRequestSchema,
  ReceiveSalePaymentRequestSchema,
  RefundSaleRequestSchema,
  RemoveItemRequestSchema,
  SetCartDiscountRequestSchema,
  SetItemQuantityRequestSchema,
  SetLineDiscountRequestSchema,
  SetSaleCustomerRequestSchema,
  SetServiceFeeRequestSchema,
  VoidSaleRequestSchema,
} from "../gen/pos_iface/v1/sale_pb";
import { ALL_LIMIT, keepPageData } from "../lib/pagination";
import { noteSaleChanged } from "./analyticReport";

export const saleKeys = {
  all: ["sales"] as const,
  list: (filters: object) => [...saleKeys.all, "list", filters] as const,
  summary: (filters: object) => [...saleKeys.all, "summary", filters] as const,
  detail: (id: string) => [...saleKeys.all, "detail", id] as const,
  todaySnapshot: () => [...saleKeys.all, "today-snapshot"] as const,
};

export function useStartSaleMutation() {
  return useMutation({
    mutationFn: () => saleClient.startSale({}),
  });
}

// The POS cart mutations below (AddItem .. CompleteSale) are meta.silentError:
// usePosCart (routes/pos/usePosCart.ts) recovers a dead draft itself and
// toasts every other error with toast.fromError. POS is their only caller.
export function useAddItemMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof AddItemRequestSchema>) => saleClient.addItem(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useSetItemQuantityMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof SetItemQuantityRequestSchema>) =>
      saleClient.setItemQuantity(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useRemoveItemMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof RemoveItemRequestSchema>) => saleClient.removeItem(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useSetSaleCustomerMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof SetSaleCustomerRequestSchema>) =>
      saleClient.setSaleCustomer(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useAttachPrescriptionMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof AttachPrescriptionRequestSchema>) =>
      saleClient.attachPrescription(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useDetachPrescriptionMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof DetachPrescriptionRequestSchema>) =>
      saleClient.detachPrescription(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useSetServiceFeeMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof SetServiceFeeRequestSchema>) =>
      saleClient.setServiceFee(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useSetLineDiscountMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof SetLineDiscountRequestSchema>) =>
      saleClient.setLineDiscount(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useClearLineDiscountMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof ClearLineDiscountRequestSchema>) =>
      saleClient.clearLineDiscount(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

export function useSetCartDiscountMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof SetCartDiscountRequestSchema>) =>
      saleClient.setCartDiscount(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
    },
  });
}

// What a completed sale changes: order history / summaries + stock reads, and
// every analytic report read (the Dashboard's today tiles among them).
// Shared with POS, which also lands here when a CompleteSale reply was lost but
// the sale did complete (usePosCart reads it back with GetSale).
export function invalidateAfterCompletedSale(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: saleKeys.all });
  void qc.invalidateQueries({ queryKey: ["stock"] });
  void qc.invalidateQueries({ queryKey: ["batches"] });
  noteSaleChanged(qc);
}

export function useCompleteSaleMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CompleteSaleRequestSchema>) => saleClient.completeSale(req),
    meta: { silentError: true },
    onSuccess: () => invalidateAfterCompletedSale(qc),
  });
}

export function useVoidSaleMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof VoidSaleRequestSchema>) => saleClient.voidSale(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: saleKeys.all }),
  });
}

// Full-order refund of a COMPLETED sale (OWNER/PHARMACIST). Invalidates sales +
// stock reads so the order list/detail, summaries, dashboards, and inventory
// reflect the reversal, and every analytic report read (a refund counts on its
// own day). VoidSale above voids a DRAFT only, which no figure counts.
export function useRefundSaleMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof RefundSaleRequestSchema>) => saleClient.refundSale(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: saleKeys.all });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["batches"] });
      noteSaleChanged(qc);
    },
  });
}

// Receive money on a credit sale ("Terima pembayaran"). Keuangan books it from
// the sale_payment_received event a moment later, so the finance reads are
// invalidated too (the posting may still be in flight when they refetch).
// meta.silentError: the dialog routes field errors itself (useServerFormErrors).
export function useReceiveSalePaymentMutation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { silentError: true },
    mutationFn: (req: MessageInitShape<typeof ReceiveSalePaymentRequestSchema>) => saleClient.receiveSalePayment(req),
    onSuccess: (res) => {
      if (res.sale?.id) qc.setQueryData(saleKeys.detail(res.sale.id), res.sale);
      void qc.invalidateQueries({ queryKey: saleKeys.all });
      void qc.invalidateQueries({ queryKey: ["finance"] });
    },
  });
}

// Print a completed sale's receipt. An empty connectorDeviceId/printerName lets
// the server resolve the saved default target (or the sole connected connector).
export function usePrintReceiptMutation() {
  return useMutation({
    mutationFn: (req: { saleId: string; connectorDeviceId?: string; printerName?: string }) =>
      saleClient.printReceipt(req),
  });
}

// Server-paginated. Returns { rows, total }. Caller sets limit/offset on filters.
export function useListSalesQuery(filters: MessageInitShape<typeof ListSalesRequestSchema> = {}) {
  const q = useQuery({
    queryKey: saleKeys.list(filters),
    placeholderData: keepPageData(saleKeys.list(filters)),
    queryFn: async () => {
      const res = await saleClient.listSales(filters);
      return { rows: res.sales, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

// Server-side aggregate over ALL rows matching the same filters as
// useListSalesQuery (NOT a client-side sum of a page). Backs the order-history
// summary bar.
export function useSalesSummaryQuery(filters: MessageInitShape<typeof GetSalesSummaryRequestSchema> = {}) {
  return useQuery({
    queryKey: saleKeys.summary(filters),
    queryFn: () => saleClient.getSalesSummary(filters),
    staleTime: 30_000,
  });
}

// Imperative one-shot fetch of ALL rows matching the filters (cap ALL_LIMIT),
// for CSV export. Not a hook — call from an export handler.
export async function fetchSalesForExport(filters: MessageInitShape<typeof ListSalesRequestSchema> = {}) {
  const res = await saleClient.listSales({ ...filters, limit: ALL_LIMIT, offset: 0 });
  return res.sales;
}

// useSaleQuery loads one sale by id (drives the OrderDetail page). The Connect
// response carries the full proto incl. items preloaded; the detail page
// resolves referenced names (customer, cashier, products) via the existing
// Resolve<Domain> hooks.
export function useSaleQuery(id: string) {
  return useQuery({
    queryKey: saleKeys.detail(id),
    queryFn: async () => {
      const res = await saleClient.getSale({ id });
      return res.sale;
    },
    enabled: !!id,
  });
}

export function useTodaySnapshotQuery(opts: { cashierUserId?: string } = {}) {
  const cashierUserId = opts.cashierUserId ?? "";
  return useQuery({
    queryKey: [...saleKeys.todaySnapshot(), { cashierUserId }],
    queryFn: async () => saleClient.getTodaySnapshot({ cashierUserId }),
    staleTime: 30_000,
  });
}
