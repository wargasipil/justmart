import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import {
  purchaseOrderClient,
  purchasePaymentClient,
  purchaseReceiptClient,
  purchaseReturnClient,
} from "../lib/clients";
import {
  CreatePurchaseOrderRequestSchema,
  GetPurchaseOrdersSummaryRequestSchema,
  ListPurchaseOrdersRequestSchema,
  UpdatePurchaseOrderRequestSchema,
} from "../gen/purchasing_iface/v1/order_pb";
import {
  CancelReceiptRequestSchema,
  CreateReceiptRequestSchema,
  ListReceiptsRequestSchema,
  ReplaceReceiptRequestSchema,
} from "../gen/purchasing_iface/v1/receipt_pb";
import { GetSupplierBalancesRequestSchema, PayPurchaseRequestSchema } from "../gen/purchasing_iface/v1/payment_pb";
import { invalidateFinance } from "./finance";
import { CreatePurchaseReturnRequestSchema } from "../gen/purchasing_iface/v1/return_pb";
import { ALL_LIMIT, DEFAULT_PAGE_SIZE, keepPageData } from "../lib/pagination";

export const purchasingKeys = {
  all: ["purchasing"] as const,
  orders: (filters: object) => [...purchasingKeys.all, "orders", filters] as const,
  order: (id: string) => [...purchasingKeys.all, "order", id] as const,
  receipts: (poId: string, page: number, pageSize: number) =>
    [...purchasingKeys.all, "receipts", poId, page, pageSize] as const,
  returns: (poId: string, page: number, pageSize: number) =>
    [...purchasingKeys.all, "returns", poId, page, pageSize] as const,
  payments: (poId: string, page: number, pageSize: number) =>
    [...purchasingKeys.all, "payments", poId, page, pageSize] as const,
  balances: (filters: object) => [...purchasingKeys.all, "balances", filters] as const,
  // Paging is deliberately absent: the summary covers every matching order, so
  // paging through the table must not refetch it.
  ordersSummary: (filters: object) => [...purchasingKeys.all, "ordersSummary", filters] as const,
};

// ---------- Orders ----------
// Server-paginated. Returns { rows, total }. Caller sets limit/offset on req.
export function usePurchaseOrdersQuery(req: MessageInitShape<typeof ListPurchaseOrdersRequestSchema> = {}) {
  const q = useQuery({
    queryKey: purchasingKeys.orders(req),
    placeholderData: keepPageData(purchasingKeys.orders(req)),
    queryFn: async () => {
      const res = await purchaseOrderClient.listPurchaseOrders(req);
      return { rows: res.orders, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

// Imperative one-shot fetch of ALL POs matching the filters (cap ALL_LIMIT), for
// CSV export. Not a hook — call from an export handler.
export async function fetchPurchaseOrdersForExport(
  req: MessageInitShape<typeof ListPurchaseOrdersRequestSchema> = {},
) {
  const res = await purchaseOrderClient.listPurchaseOrders({ ...req, limit: ALL_LIMIT, offset: 0 });
  return res.orders;
}

/**
 * Restock totals (orders, distinct products, ordered base units, value) over
 * every order matching the active filters — the stat row above the list.
 *
 * Server-side aggregate on purpose: summing `usePurchaseOrdersQuery().rows`
 * would sum ONE PAGE, so the figures would change as the user pages. The status
 * tab is part of the filter set, so each tab summarizes itself. Mirrors
 * useSalesSummaryQuery on /orders and useProductsSummaryQuery on /products.
 */
export function usePurchaseOrdersSummaryQuery(
  req: MessageInitShape<typeof GetPurchaseOrdersSummaryRequestSchema> = {},
  enabled = true,
) {
  return useQuery({
    queryKey: purchasingKeys.ordersSummary(req),
    queryFn: () => purchaseOrderClient.getPurchaseOrdersSummary(req),
    enabled,
  });
}

export function usePurchaseOrderQuery(id: string, enabled = true) {
  return useQuery({
    queryKey: purchasingKeys.order(id),
    queryFn: async () => {
      const res = await purchaseOrderClient.getPurchaseOrder({ id });
      return res.order;
    },
    enabled: enabled && !!id,
  });
}

export function useCreatePurchaseOrderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreatePurchaseOrderRequestSchema>) =>
      purchaseOrderClient.createPurchaseOrder(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
    },
  });
}

export function useUpdatePurchaseOrderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdatePurchaseOrderRequestSchema>) =>
      purchaseOrderClient.updatePurchaseOrder(req),
    onSuccess: (res) => {
      if (res.order?.id) {
        void qc.invalidateQueries({ queryKey: purchasingKeys.order(res.order.id) });
      }
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
    },
  });
}

export function useSendPurchaseOrderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => purchaseOrderClient.sendPurchaseOrder({ id }),
    onSuccess: () => qc.invalidateQueries({ queryKey: purchasingKeys.all }),
  });
}

export function useVoidPurchaseOrderMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => purchaseOrderClient.voidPurchaseOrder({ id }),
    onSuccess: () => qc.invalidateQueries({ queryKey: purchasingKeys.all }),
  });
}

// ---------- Receipts ----------
// Server-paginated; returns { rows, total }.
export function useReceiptsQuery(
  req: MessageInitShape<typeof ListReceiptsRequestSchema>,
  opts: { page?: number; pageSize?: number } = {},
) {
  const { page = 0, pageSize = DEFAULT_PAGE_SIZE } = opts;
  const q = useQuery({
    queryKey: purchasingKeys.receipts(req.purchaseOrderId ?? "", page, pageSize),
    placeholderData: keepPageData(purchasingKeys.receipts(req.purchaseOrderId ?? "", page, pageSize)),
    queryFn: async () => {
      const res = await purchaseReceiptClient.listReceipts({
        ...req,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.receipts, total: res.total };
    },
    enabled: !!req.purchaseOrderId,
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

export function useCreateReceiptMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateReceiptRequestSchema>) =>
      purchaseReceiptClient.createReceipt(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
      void qc.invalidateQueries({ queryKey: ["batches"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
}

// Cancel an accepted restock entered in error ("batal terima"). Undoes the lots
// the receipt created, so it invalidates the same caches a receive does — plus
// products (the last-restock cost is rebuilt) and the restock history tab.
export function useCancelReceiptMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CancelReceiptRequestSchema>) =>
      purchaseReceiptClient.cancelReceipt(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
      void qc.invalidateQueries({ queryKey: ["batches"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["products"] });
      void qc.invalidateQueries({ queryKey: ["productRestocks"] });
    },
  });
}

// Edit a delivery ("ubah penerimaan"): the server cancels the receipt and
// receives the corrected lines as a new one, in one transaction. Both halves'
// caches move, so it invalidates the union of what a receive and a cancel do.
export function useReplaceReceiptMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ReplaceReceiptRequestSchema>) =>
      purchaseReceiptClient.replaceReceipt(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
      void qc.invalidateQueries({ queryKey: ["batches"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
      void qc.invalidateQueries({ queryKey: ["products"] });
      void qc.invalidateQueries({ queryKey: ["productRestocks"] });
    },
  });
}

// ---------- Returns ----------
// Server-paginated; returns { rows, total }.
export function usePurchaseReturnsQuery(
  purchaseOrderId: string,
  opts: { page?: number; pageSize?: number } = {},
) {
  const { page = 0, pageSize = DEFAULT_PAGE_SIZE } = opts;
  const q = useQuery({
    queryKey: purchasingKeys.returns(purchaseOrderId, page, pageSize),
    placeholderData: keepPageData(purchasingKeys.returns(purchaseOrderId, page, pageSize)),
    queryFn: async () => {
      const res = await purchaseReturnClient.listPurchaseReturns({
        purchaseOrderId,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.returns, total: res.total };
    },
    enabled: !!purchaseOrderId,
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

export function useCreatePurchaseReturnMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreatePurchaseReturnRequestSchema>) =>
      purchaseReturnClient.createPurchaseReturn(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
      void qc.invalidateQueries({ queryKey: ["batches"] });
      void qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
}

// ---------- Payments ----------
// A payment from an account posts out of it (server-side, via the event bus),
// so the finance reads move too: balances, the statement, the report. The
// payment history list lives under purchasingKeys.all. The dialog routes field
// tokens (purchasing.paid_on_future, …) through useServerFormErrors.
export function usePayPurchaseMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof PayPurchaseRequestSchema>) =>
      purchasePaymentClient.payPurchase(req),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
      invalidateFinance(qc);
    },
    // A refused payment (e.g. purchasing.overpay because someone else paid
    // while the dialog was open) means the order moved on: reload it so the
    // open PayDialog shows, and caps the amount at, what is really owed.
    onError: () => {
      void qc.invalidateQueries({ queryKey: purchasingKeys.all });
    },
    meta: { silentError: true },
  });
}

// One order's payment history, newest first. Server-paginated; returns
// { rows, total }. Payments made before the history existed are only in the
// order's paid_amount and have no row here.
export function useSupplierPaymentsQuery(
  purchaseOrderId: string,
  opts: { page?: number; pageSize?: number } = {},
) {
  const { page = 0, pageSize = DEFAULT_PAGE_SIZE } = opts;
  const key = purchasingKeys.payments(purchaseOrderId, page, pageSize);
  const q = useQuery({
    queryKey: key,
    placeholderData: keepPageData(key),
    queryFn: async () => {
      const res = await purchasePaymentClient.listSupplierPayments({
        purchaseOrderId,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.payments, total: res.total };
    },
    enabled: !!purchaseOrderId,
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

export function useSupplierBalancesQuery(req: MessageInitShape<typeof GetSupplierBalancesRequestSchema> = {}) {
  return useQuery({
    queryKey: purchasingKeys.balances(req),
    queryFn: async () => {
      const res = await purchasePaymentClient.getSupplierBalances(req);
      return res.balances;
    },
  });
}
