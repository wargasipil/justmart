import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { ExpiryDefault, type Product } from "@gen/inventory_iface/v1/product_pb";
import { PriceAgreementValidity } from "@gen/inventory_iface/v1/price_agreement_pb";
import type { CreatePurchaseOrderRequestSchema, UpdatePurchaseOrderRequestSchema } from "@gen/purchasing_iface/v1/order_pb";
import type { CreateReceiptRequestSchema } from "@gen/purchasing_iface/v1/receipt_pb";
import type { CreatePurchaseReturnRequestSchema } from "@gen/purchasing_iface/v1/return_pb";

import {
  financeClient,
  manufacturerClient,
  priceAgreementClient,
  productClient,
  purchaseOrderClient,
  purchasePaymentClient,
  purchaseReceiptClient,
  purchaseReturnClient,
  supplierClient,
  userClient,
  warehouseClient,
} from "../../lib/clients";
import { warehouseCall } from "../../lib/warehouse";
import { type Agreed, agreedKey, type ProductLike } from "./model/lines";
import type { DayRange } from "../../lib/period";
import { type DateField, listWindow, type PeriodSel } from "./model/period";
import type { ExpiryRule } from "./model/receive";
import { type Quick, requestOfQuick } from "./model/status";

// The restock screens' server state. Keys start with "purchasing"; anything
// that changes an order also refreshes the supplier pages (their orders and
// bills), stock (a receipt or a return moves it) and money (a payment posts).

export const PAGE_SIZE = 40;
const ALL_LIMIT = 1000;

export interface ListOpts {
  quick: Quick;
  period: PeriodSel;
  // range: the days of a custom period (null otherwise).
  range: DayRange | null;
  // dateField: which date the period reads (made / goods in).
  dateField: DateField;
  supplierId: string;
  // manufacturerId: orders with at least one line from this pabrik.
  manufacturerId: string;
  query: string;
  page: number;
}

const uniq = (ids: readonly string[]) => [...new Set(ids.filter(Boolean))].sort();

export const poKeys = {
  all: ["purchasing"] as const,
  list: (o: ListOpts) => ["purchasing", "list", o] as const,
  counts: (o: Omit<ListOpts, "quick" | "page">) => ["purchasing", "counts", o] as const,
  one: (id: string) => ["purchasing", "one", id] as const,
  receipts: (id: string) => ["purchasing", "receipts", id] as const,
  returns: (id: string) => ["purchasing", "returns", id] as const,
  payments: (id: string) => ["purchasing", "payments", id] as const,
  suppliers: (ids: readonly string[]) => ["purchasing", "suppliers", ids] as const,
  users: (ids: readonly string[]) => ["purchasing", "users", ids] as const,
  makers: (ids: readonly string[]) => ["purchasing", "makers", ids] as const,
  agreed: (supplierId: string) => ["purchasing", "agreed", supplierId] as const,
  expiry: (ids: readonly string[]) => ["purchasing", "expiry", ids] as const,
  product: (id: string) => ["purchasing", "product", id] as const,
  lowStock: (warehouseId: string) => ["purchasing", "lowStock", warehouseId] as const,
  warehouses: ["warehouses", "all"] as const,
};

// filterOf: the ListPurchaseOrders filter of the list (Ekspor CSV sends the same).
export function filterOf(o: Omit<ListOpts, "page">) {
  const { status, needsAction } = requestOfQuick(o.quick);
  return {
    status,
    needsAction,
    supplierId: o.supplierId,
    manufacturerId: o.manufacturerId,
    query: o.query,
    dateField: o.dateField,
    ...listWindow(o.period, needsAction, undefined, o.range),
  };
}

export function usePoList(o: ListOpts) {
  return useQuery({
    queryKey: poKeys.list(o),
    queryFn: async () => {
      const res = await purchaseOrderClient.listPurchaseOrders({ ...filterOf(o), limit: PAGE_SIZE, offset: o.page * PAGE_SIZE });
      return { rows: res.orders, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

// useChipCounts: the status chips' counts under the period, supplier and
// search; "Perlu tindakan" over all time (its list ignores the period).
export function useChipCounts(o: Omit<ListOpts, "quick" | "page">) {
  return useQuery({
    queryKey: poKeys.counts(o),
    queryFn: async () => {
      const base = { supplierId: o.supplierId, manufacturerId: o.manufacturerId, query: o.query, dateField: o.dateField };
      const [inPeriod, allTime] = await Promise.all([
        purchaseOrderClient.getPurchaseOrdersSummary({ ...base, ...listWindow(o.period, false, undefined, o.range) }),
        purchaseOrderClient.getPurchaseOrdersSummary({ ...base, ...listWindow(o.period, true) }),
      ]);
      return { statusCounts: inPeriod.statusCounts, needsActionCount: allTime.needsActionCount };
    },
    placeholderData: keepPreviousData,
  });
}

export function usePo(id: string) {
  return useQuery({
    queryKey: poKeys.one(id),
    queryFn: async () => {
      const res = await purchaseOrderClient.getPurchaseOrder({ id });
      if (!res.order) throw new Error("purchase order not found");
      return res.order;
    },
    enabled: !!id,
  });
}

export function useReceipts(poId: string) {
  return useQuery({
    queryKey: poKeys.receipts(poId),
    queryFn: async () => (await purchaseReceiptClient.listReceipts({ purchaseOrderId: poId, limit: ALL_LIMIT })).receipts,
    enabled: !!poId,
  });
}

export function useReturns(poId: string) {
  return useQuery({
    queryKey: poKeys.returns(poId),
    queryFn: async () => (await purchaseReturnClient.listPurchaseReturns({ purchaseOrderId: poId, limit: ALL_LIMIT })).returns,
    enabled: !!poId,
  });
}

export function usePayments(poId: string) {
  return useQuery({
    queryKey: poKeys.payments(poId),
    queryFn: async () => (await purchasePaymentClient.listSupplierPayments({ purchaseOrderId: poId, limit: ALL_LIMIT })).payments,
    enabled: !!poId,
  });
}

export function useSupplierNames(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: poKeys.suppliers(u),
    queryFn: async () => new Map((await supplierClient.resolveSuppliers({ ids: u })).suppliers.map((s) => [s.id, s])),
    enabled: u.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

export function useUserNames(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: poKeys.users(u),
    queryFn: async () => {
      const res = await userClient.resolveUsers({ ids: u });
      return new Map(res.users.map((x) => [x.id, x.name || x.email.split("@")[0] || x.email]));
    },
    enabled: u.length > 0,
    staleTime: 5 * 60_000,
  });
}

export function useMakerNames(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: poKeys.makers(u),
    queryFn: async () => new Map((await manufacturerClient.resolveManufacturers({ ids: u })).manufacturers.map((m) => [m.id, m])),
    enabled: u.length > 0,
    staleTime: 5 * 60_000,
    placeholderData: keepPreviousData,
  });
}

// Money account names of a page of payments (Kas & bank).
export function useAccountNames(ids: readonly string[]) {
  const u = uniq(ids);
  return useQuery({
    queryKey: ["purchasing", "accounts", u],
    queryFn: async () => new Map((await financeClient.resolveAccounts({ ids: u })).accounts.map((a) => [a.id, a.name])),
    enabled: u.length > 0,
    staleTime: 5 * 60_000,
  });
}

export function useMakerSearch(query: string) {
  return useQuery({
    queryKey: ["purchasing", "makerSearch", query],
    queryFn: async () => (await manufacturerClient.searchManufacturers({ query, limit: 8 })).manufacturers,
    enabled: query !== "",
  });
}

// useAgreed: the supplier's prices in force, by product + unit.
export function useAgreed(supplierId: string) {
  return useQuery({
    queryKey: poKeys.agreed(supplierId),
    queryFn: async (): Promise<Agreed> => {
      const res = await priceAgreementClient.listPriceAgreements({
        supplierId,
        validity: PriceAgreementValidity.CURRENT,
        limit: ALL_LIMIT,
      });
      return new Map(res.agreements.map((a) => [agreedKey(a.productId, a.productUnitId), Number(a.price)]));
    },
    enabled: !!supplierId,
    staleTime: 60_000,
  });
}

export const NO_AGREED: Agreed = new Map();

// Products searched in the destination warehouse (ready stock is its own).
export function useProductSearch(query: string, warehouseId: string) {
  return useQuery({
    queryKey: ["purchasing", "productSearch", warehouseId, query],
    queryFn: async () => (await productClient.listProducts({ query, limit: 8 }, warehouseCall(warehouseId || undefined))).products,
    enabled: query !== "",
    placeholderData: keepPreviousData,
  });
}

// useProducts: the full products of an order's lines (units, stock), for Edit
// and Duplicate. One GetProduct per line; an order has a handful.
export function useProducts(ids: readonly string[], warehouseId: string) {
  const u = uniq(ids);
  const results = useQueries({
    queries: u.map((id) => ({
      queryKey: [...poKeys.product(id), warehouseId],
      queryFn: async () => (await productClient.getProduct({ id }, warehouseCall(warehouseId || undefined))).product ?? null,
      staleTime: 30_000,
    })),
  });
  const loading = results.some((r) => r.isPending);
  const map = new Map<string, ProductLike>();
  for (const r of results) if (r.data) map.set(r.data.id, asLike(r.data));
  return { loading, map };
}

export function asLike(p: Product): ProductLike {
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    unit: p.unit,
    units: p.units,
    readyStock: p.readyStock || p.totalStock,
    onOrderStock: p.onOrderStock,
    lastRestockPrice: p.lastRestockPrice,
    manufacturerId: p.manufacturerId,
    manufacturerIds: p.manufacturerIds,
    minStock: p.minStock,
  };
}

// useLowStock: "Saran restok": the warehouse's products under the low-stock
// threshold (ListLowStock), with the threshold.
export function useLowStock(warehouseId: string, enabled = true) {
  return useQuery({
    queryKey: poKeys.lowStock(warehouseId),
    queryFn: async () => {
      const res = await productClient.listLowStock({ limit: ALL_LIMIT }, warehouseCall(warehouseId || undefined));
      return { products: res.products.map(asLike), threshold: res.threshold, total: res.total };
    },
    enabled,
    staleTime: 30_000,
  });
}

export function useAllWarehouses() {
  return useQuery({
    queryKey: poKeys.warehouses,
    queryFn: async () => (await warehouseClient.listWarehouses({ limit: ALL_LIMIT })).warehouses,
    staleTime: 60_000,
  });
}

// useExpiryRules: each product's expiry setting (GetProductExpiryDefaults).
export function useExpiryRules(ids: readonly string[], enabled: boolean) {
  const u = uniq(ids);
  return useQuery({
    queryKey: poKeys.expiry(u),
    queryFn: async () => {
      const res = await productClient.getProductExpiryDefaults({ productIds: u });
      return new Map<string, ExpiryRule>(
        res.defaults.map((d) => [
          d.productId,
          {
            mode: d.expiryDefault === ExpiryDefault.NONE ? "none" : d.expiryDefault === ExpiryDefault.MONTHS ? "months" : "manual",
            months: d.expiryDefaultMonths,
            prescription: d.prescriptionRequired,
          },
        ]),
      );
    },
    enabled: enabled && u.length > 0,
  });
}

// Everything an order's change touches.
const TOUCHED = new Set(["purchasing", "suppliers", "batches", "movements", "stock", "products", "productDetail", "warehouses", "warehouse-stats", "money", "priceAgreements"]);

export function useInvalidatePurchasing() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ predicate: (q) => TOUCHED.has(String(q.queryKey[0])) });
}

function useWrite<A, R>(fn: (a: A) => Promise<R>) {
  const invalidate = useInvalidatePurchasing();
  return useMutation({ mutationFn: fn, onSuccess: () => invalidate(), meta: { silentError: true } });
}

export type CreateReq = MessageInitShape<typeof CreatePurchaseOrderRequestSchema>;
export type UpdateReq = MessageInitShape<typeof UpdatePurchaseOrderRequestSchema>;

// Create goes to the destination warehouse (the order is stamped with it).
export const useCreatePo = () =>
  useWrite(async ({ req, warehouseId }: { req: CreateReq; warehouseId: string }) =>
    (await purchaseOrderClient.createPurchaseOrder(req, warehouseCall(warehouseId || undefined))).order!,
  );
export const useUpdatePo = () => useWrite(async (req: UpdateReq) => (await purchaseOrderClient.updatePurchaseOrder(req)).order!);
export const useSendPo = () => useWrite(async (id: string) => (await purchaseOrderClient.sendPurchaseOrder({ id })).order!);
export const useVoidPo = () =>
  useWrite(async ({ id, reason }: { id: string; reason?: string }) => (await purchaseOrderClient.voidPurchaseOrder({ id, reason: reason ?? "" })).order!);
// Tutup PO (card BF2): close a partly received order with what came in.
export const useClosePo = () =>
  useWrite(async ({ id, reason }: { id: string; reason: string }) => (await purchaseOrderClient.closePurchaseOrder({ id, reason })).order!);

// A receipt lands in the order's own warehouse.
export const useReceive = () =>
  useWrite(async ({ req, warehouseId }: { req: MessageInitShape<typeof CreateReceiptRequestSchema>; warehouseId: string }) =>
    (await purchaseReceiptClient.createReceipt(req, warehouseCall(warehouseId || undefined))).receipt!,
  );
export const useCancelReceipt = () =>
  useWrite(async ({ id, reason, warehouseId }: { id: string; reason: string; warehouseId: string }) =>
    (await purchaseReceiptClient.cancelReceipt({ id, reason }, warehouseCall(warehouseId || undefined))).receipt!,
  );
export const useReturnGoods = () =>
  useWrite(async ({ req, warehouseId }: { req: MessageInitShape<typeof CreatePurchaseReturnRequestSchema>; warehouseId: string }) =>
    (await purchaseReturnClient.createPurchaseReturn(req, warehouseCall(warehouseId || undefined))).purchaseReturn!,
  );
export const useAddMaker = () =>
  useWrite(async ({ productId, manufacturerId }: { productId: string; manufacturerId: string }) =>
    productClient.addProductManufacturer({ productId, manufacturerId }),
  );
