import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import type { CreateSupplierRequestSchema, UpdateSupplierRequestSchema } from "@gen/inventory_iface/v1/supplier_pb";
import type { PayPurchaseRequestSchema } from "@gen/purchasing_iface/v1/payment_pb";

import {
  priceAgreementClient,
  productClient,
  purchaseOrderClient,
  purchasePaymentClient,
  supplierClient,
} from "../../lib/clients";
import { PAGE_SIZE } from "./format";

// The supplier screens' server state. Every key starts with "suppliers", so a
// change (save, archive, pay) refreshes the list, the tiles and the detail
// tabs with one invalidation.

// Bills of one supplier are its POs with something left to pay; a shop has
// few at a time, so one capped request serves the bills tab, the warnings and
// the pay dialog (the old frontend's ALL_LIMIT).
const ALL_LIMIT = 1000;

export interface ListOpts {
  includeInactive: boolean;
  query: string;
  page: number;
}

export const supplierKeys = {
  all: ["suppliers"] as const,
  list: (o: ListOpts) => ["suppliers", "list", o] as const,
  summary: (includeInactive: boolean, query: string) => ["suppliers", "summary", includeInactive, query] as const,
  balances: ["suppliers", "balances"] as const,
  one: (id: string) => ["suppliers", "one", id] as const,
  orders: (id: string, page: number) => ["suppliers", "orders", id, page] as const,
  bills: (id: string) => ["suppliers", "bills", id] as const,
  restocks: (id: string, query: string, page: number) => ["suppliers", "restocks", id, query, page] as const,
  agreements: (id: string, page: number) => ["suppliers", "agreements", id, page] as const,
  products: (ids: readonly string[]) => ["suppliers", "productRefs", ids] as const,
};

export function useSupplierList(o: ListOpts) {
  return useQuery({
    queryKey: supplierKeys.list(o),
    queryFn: async () => {
      const res = await supplierClient.listSuppliers({
        includeInactive: o.includeInactive,
        query: o.query,
        limit: PAGE_SIZE,
        offset: o.page * PAGE_SIZE,
      });
      return { rows: res.suppliers, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// The count over every matching supplier (not the page).
export function useSupplierSummary(includeInactive: boolean, query: string) {
  return useQuery({
    queryKey: supplierKeys.summary(includeInactive, query),
    queryFn: () => supplierClient.getSuppliersSummary({ includeInactive, query }),
  });
}

// What the shop owes each active supplier and its open POs: one server
// aggregate for the whole list (GetSupplierBalances), keyed by supplier id.
export function useBalances() {
  return useQuery({
    queryKey: supplierKeys.balances,
    queryFn: async () => {
      const res = await purchasePaymentClient.getSupplierBalances({ onlyOutstanding: false });
      return new Map(res.balances.map((b) => [b.supplierId, b]));
    },
  });
}

export function useSupplier(id: string) {
  return useQuery({
    queryKey: supplierKeys.one(id),
    queryFn: async () => {
      const res = await supplierClient.getSupplier({ id });
      if (!res.supplier) throw new Error("supplier not found");
      return res.supplier;
    },
    enabled: !!id,
  });
}

export function useSupplierOrders(supplierId: string, page: number) {
  return useQuery({
    queryKey: supplierKeys.orders(supplierId, page),
    queryFn: async () => {
      const res = await purchaseOrderClient.listPurchaseOrders({ supplierId, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: res.orders, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!supplierId,
  });
}

// The POs of this supplier with something left to pay (not DRAFT, not
// VOIDED: the server's only_outstanding filter, the same rule as the old
// frontend's Pay button).
export function useSupplierBills(supplierId: string, enabled = true) {
  return useQuery({
    queryKey: supplierKeys.bills(supplierId),
    queryFn: async () => {
      const res = await purchaseOrderClient.listPurchaseOrders({ supplierId, onlyOutstanding: true, limit: ALL_LIMIT });
      return { rows: res.orders, total: res.total };
    },
    enabled: enabled && !!supplierId,
  });
}

export function useSupplierRestocks(supplierId: string, query: string, page: number) {
  return useQuery({
    queryKey: supplierKeys.restocks(supplierId, query, page),
    queryFn: async () => {
      const res = await supplierClient.listSupplierRestocks({ supplierId, query, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: res.restocks, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!supplierId,
  });
}

export function useSupplierAgreements(supplierId: string, page: number) {
  return useQuery({
    queryKey: supplierKeys.agreements(supplierId, page),
    queryFn: async () => {
      const res = await priceAgreementClient.listPriceAgreements({ supplierId, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      return { rows: res.agreements, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!supplierId,
  });
}

// Product names for a page of rows, resolved by id (never a full preload).
export function useProductRefs(ids: readonly string[]) {
  const unique = [...new Set(ids)].sort();
  return useQuery({
    queryKey: supplierKeys.products(unique),
    queryFn: async () => {
      const res = await productClient.resolveProducts({ ids: unique });
      return new Map(res.products.map((p) => [p.id, p]));
    },
    enabled: unique.length > 0,
    staleTime: 5 * 60_000,
  });
}

function useInvalidate() {
  const qc = useQueryClient();
  // "purchasing" is the PO screens' prefix: a payment changes them too.
  return () => Promise.all([qc.invalidateQueries({ queryKey: supplierKeys.all }), qc.invalidateQueries({ queryKey: ["purchasing"] })]);
}

// Create / update: the dialog shows a field error (code or name taken), so
// no global toast.
export function useCreateSupplier() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof CreateSupplierRequestSchema>) => (await supplierClient.createSupplier(req)).supplier!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useUpdateSupplier() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof UpdateSupplierRequestSchema>) => (await supplierClient.updateSupplier(req)).supplier!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Archive / restore have no form: a refusal (supplier.name_taken on restore)
// is the global toast.
export function useArchiveSupplier() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => supplierClient.archiveSupplier({ id }),
    onSuccess: () => invalidate(),
  });
}

export function useUnarchiveSupplier() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (id: string) => supplierClient.unarchiveSupplier({ id }),
    onSuccess: () => invalidate(),
  });
}

// PayPurchase records a payment on ONE purchase order, exactly as the old
// frontend's pay dialog does (purchase_order_id + amount + note). The dialog
// reports a failure itself.
export function usePayPurchase() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof PayPurchaseRequestSchema>) => purchasePaymentClient.payPurchase(req),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}
