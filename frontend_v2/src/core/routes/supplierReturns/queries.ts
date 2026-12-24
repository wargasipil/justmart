import type { MessageInitShape } from "@bufbuild/protobuf";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  CashOutSupplierCreditRequestSchema,
  CreateSupplierReturnRequestSchema,
  PurchaseReturn,
  SettleSupplierReturnRequestSchema,
} from "@gen/purchasing_iface/v1/return_pb";

import { batchClient, productClient, purchaseReceiptClient, purchaseReturnClient, supplierClient } from "../../lib/clients";
import { warehouseCall } from "../../lib/warehouse";
import { type BatchLike, type Quick, quickStatuses } from "./model";

// Retur ke pemasok (card RT2). Keys sit under "purchasing" (the order pages
// show their returns and the Riwayat keys live there too); a write refreshes
// stock, the supplier pages and money as well.

export const PAGE_SIZE = 25;
export const retKeys = {
  all: ["purchasing", "supplierReturns"] as const,
  list: (o: unknown) => ["purchasing", "supplierReturns", "list", o] as const,
  summary: (o: unknown) => ["purchasing", "supplierReturns", "summary", o] as const,
  one: (id: string) => ["purchasing", "supplierReturns", "one", id] as const,
  credit: (supplierId: string) => ["purchasing", "supplierReturns", "credit", supplierId] as const,
  entries: (supplierId: string, page: number) => ["purchasing", "supplierReturns", "entries", supplierId, page] as const,
  overdue: ["purchasing", "supplierReturns", "overdue"] as const,
};

export interface ListOpts {
  quick: Quick;
  query: string;
  supplierId: string;
  fromUnix: bigint;
  toUnix: bigint;
}

export function listRequestOf(o: ListOpts) {
  return {
    statuses: quickStatuses(o.quick),
    needsAction: o.quick === "action",
    query: o.query,
    supplierId: o.supplierId,
    fromUnix: o.quick === "action" ? 0n : o.fromUnix,
    toUnix: o.quick === "action" ? 0n : o.toUnix,
  };
}

export function useReturnList(o: ListOpts, page: number, pageSize = PAGE_SIZE) {
  return useQuery({
    queryKey: retKeys.list({ ...o, page, pageSize }),
    queryFn: async () => {
      const res = await purchaseReturnClient.listPurchaseReturns({
        ...listRequestOf(o),
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.returns, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

export function useReturnSummary(o: Omit<ListOpts, "quick">, enabled = true) {
  return useQuery({
    queryKey: retKeys.summary(o),
    queryFn: () =>
      purchaseReturnClient.getPurchaseReturnsSummary({
        query: o.query,
        supplierId: o.supplierId,
        fromUnix: o.fromUnix,
        toUnix: o.toUnix,
      }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useReturn(id: string) {
  return useQuery({
    queryKey: retKeys.one(id),
    queryFn: async () => (await purchaseReturnClient.getPurchaseReturn({ id })).purchaseReturn!,
    enabled: !!id,
  });
}

// The bell (S4 = a): returns open 14 days after they were sent.
export function useOverdueReturns(enabled: boolean) {
  return useQuery({
    queryKey: retKeys.overdue,
    queryFn: async () =>
      (
        await purchaseReturnClient.listPurchaseReturns({
          overdueOnly: true,
          limit: 20,
        })
      ).returns,
    enabled,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    meta: { silentError: true },
  });
}

export function useSupplierCredit(supplierId: string, enabled = true) {
  return useQuery({
    queryKey: retKeys.credit(supplierId),
    queryFn: () => purchaseReturnClient.getSupplierCredit({ supplierId }),
    enabled: enabled && !!supplierId,
  });
}

export const ENTRIES_PAGE = 10;
export function useCreditEntries(supplierId: string, page: number) {
  return useQuery({
    queryKey: retKeys.entries(supplierId, page),
    queryFn: async () => {
      const res = await purchaseReturnClient.listSupplierCreditEntries({
        supplierId,
        limit: ENTRIES_PAGE,
        offset: page * ENTRIES_PAGE,
      });
      return { rows: res.entries, total: res.total };
    },
    enabled: !!supplierId,
    placeholderData: keepPreviousData,
  });
}

export function useSupplierReturns(supplierId: string, page: number) {
  return useQuery({
    queryKey: retKeys.list({ supplierId, page, supplierTab: true }),
    queryFn: async () => {
      const res = await purchaseReturnClient.listPurchaseReturns({
        supplierId,
        limit: ENTRIES_PAGE,
        offset: page * ENTRIES_PAGE,
      });
      return { rows: res.returns, total: res.total };
    },
    enabled: !!supplierId,
    placeholderData: keepPreviousData,
  });
}

export function useSupplierName(id: string) {
  return useQuery({
    queryKey: ["purchasing", "supplierReturns", "supplierName", id],
    queryFn: async () => (await supplierClient.resolveSuppliers({ ids: [id] })).suppliers[0]?.name ?? "",
    enabled: !!id,
    staleTime: 60_000,
  });
}

// ---- Writes ----

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [["purchasing"], ["stock"], ["productDetail"], ["products"], ["suppliers"], ["money"], ["bell"]].map((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
    );
}

export function useCreateReturn() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof CreateSupplierReturnRequestSchema>) =>
      (await purchaseReturnClient.createSupplierReturn(req, warehouseCall(req.warehouseId || undefined))).purchaseReturn!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useSendReturn() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id: string; sentOn: bigint }) => (await purchaseReturnClient.sendSupplierReturn(v)).purchaseReturn!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useCancelReturn() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id: string; reason: string }) => (await purchaseReturnClient.cancelSupplierReturn(v)).purchaseReturn!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useSettleReturn() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (req: MessageInitShape<typeof SettleSupplierReturnRequestSchema>) =>
      (await purchaseReturnClient.settleSupplierReturn(req)).purchaseReturn!,
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useCashOut() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CashOutSupplierCreditRequestSchema>) => purchaseReturnClient.cashOutSupplierCredit(req),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// ---- Lots for the form ----

export interface PickedLot {
  batch: BatchLike;
  productName: string;
  sku: string;
  receiptItemId?: string;
}

async function names(ids: string[]) {
  const uniq = [...new Set(ids)].filter(Boolean);
  if (uniq.length === 0) return new Map<string, { name: string; sku: string }>();
  const res = await productClient.resolveProducts({ ids: uniq });
  return new Map(res.products.map((p) => [p.id, { name: p.name, sku: p.sku }]));
}

// searchLots: in-stock lots of the warehouse matching the text, kept to the
// supplier's own and those with no supplier ("Tambah batch", S2 = b).
export async function searchLots(query: string, supplierId: string, warehouseId: string): Promise<PickedLot[]> {
  const res = await batchClient.listBatches({ query, onlyInStock: true, limit: 50, supplierId: "" }, warehouseCall(warehouseId || undefined));
  const lots = res.batches.filter((b) => !b.supplierId || !supplierId || b.supplierId === supplierId);
  const n = await names(lots.map((b) => b.productId));
  return lots.map((b) => ({
    batch: b,
    productName: n.get(b.productId)?.name ?? "",
    sku: n.get(b.productId)?.sku ?? "",
  }));
}

// poLots: the lots an order brought in that are still in stock (the order
// page's "Retur barang" opens the form with them), each with its receipt line.
export async function poLots(poId: string, warehouseId: string): Promise<PickedLot[]> {
  const receipts = (
    await purchaseReceiptClient.listReceipts({
      purchaseOrderId: poId,
      limit: 1000,
    })
  ).receipts;
  const want = new Map<string, string>(); // batch -> receipt item
  const products = new Set<string>();
  for (const r of receipts) {
    if (r.voidedAt) continue;
    for (const it of r.items) {
      if (!it.batchId) continue;
      want.set(it.batchId, it.id);
      products.add(it.productId);
    }
  }
  const out: PickedLot[] = [];
  const n = await names([...products]);
  for (const productId of products) {
    const res = await batchClient.listBatches({ productId, onlyInStock: true, limit: 1000 }, warehouseCall(warehouseId || undefined));
    for (const b of res.batches) {
      const item = want.get(b.id);
      if (!item) continue;
      out.push({
        batch: b,
        productName: n.get(productId)?.name ?? "",
        sku: n.get(productId)?.sku ?? "",
        receiptItemId: item,
      });
    }
  }
  return out;
}

// lotsByIds: lots named in the address (a reload of the form, Duplikat).
export async function lotsByIds(ids: string[], warehouseId: string): Promise<PickedLot[]> {
  const call = warehouseCall(warehouseId || undefined);
  const got = await Promise.all(
    ids.map((id) =>
      batchClient
        .getBatch({ id }, call)
        .then((r) => r.batch)
        .catch(() => undefined),
    ),
  );
  const batches = got.filter((b) => !!b);
  // GetBatch carries no units: read them from the product's lots list.
  const units = new Map<string, BatchLike["units"]>();
  for (const pid of new Set(batches.map((b) => b.productId))) {
    const p = await productClient.getProduct({ id: pid }).catch(() => undefined);
    if (p?.product) units.set(pid, p.product.units);
  }
  const n = await names(batches.map((b) => b.productId));
  return batches.map((b) => ({
    batch: { ...b, units: units.get(b.productId) ?? [] },
    productName: n.get(b.productId)?.name ?? "",
    sku: n.get(b.productId)?.sku ?? "",
  }));
}

export const duplicateIds = (r: PurchaseReturn) => [...new Set(r.items.map((it) => it.batchId).filter(Boolean))];
