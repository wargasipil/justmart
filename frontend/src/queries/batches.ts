import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { batchClient } from "../lib/clients";
import {
  ExpirySource,
  CreateBatchRequestSchema,
  ImportStockRequestSchema,
  SetBatchExpiryRequestSchema,
  UpdateBatchRequestSchema,
} from "../gen/inventory_iface/v1/batch_pb";

import { ALL_LIMIT, DEFAULT_PAGE_SIZE, keepPageData } from "../lib/pagination";

export type BatchesQueryOpts = {
  productId?: string;
  supplierId?: string;
  /** The lot's own maker (batches.manufacturer_id), not the product's list. */
  manufacturerId?: string;
  onlyInStock?: boolean;
  query?: string;
  fromUnix?: number;
  toUnix?: number;
  dateField?: string; // "received" | "expiry"
  /** Only lots whose expiry came from this source; UNSPECIFIED = any. DEFAULT is the shelf-check worklist. */
  expirySource?: ExpirySource;
  /** Server-side sort column ("" = default, soonest expiry first): batch_number | supplier | expiry | cost | qty. */
  sortBy?: string;
  /** Descending; ignored when sortBy is "". */
  sortDesc?: boolean;
  page?: number;
  pageSize?: number;
};

export const batchKeys = {
  all: ["batches"] as const,
  list: (opts: Required<BatchesQueryOpts>) =>
    [...batchKeys.all, "list", opts] as const,
  expiryChanges: (batchId: string, page: number, pageSize: number) =>
    [...batchKeys.all, "expiryChanges", batchId, page, pageSize] as const,
};

// Server-paginated. Returns { rows, total }. For page-level maps pass
// { pageSize: ALL_LIMIT } or use useAllBatchesQuery.
export function useBatchesQuery(opts: BatchesQueryOpts = {}) {
  const {
    productId = "",
    supplierId = "",
    manufacturerId = "",
    onlyInStock = false,
    query = "",
    fromUnix = 0,
    toUnix = 0,
    dateField = "",
    expirySource = ExpirySource.UNSPECIFIED,
    sortBy = "",
    sortDesc = false,
    page = 0,
    pageSize = DEFAULT_PAGE_SIZE,
  } = opts;
  const key = batchKeys.list({
    productId, supplierId, manufacturerId, onlyInStock, query, fromUnix, toUnix, dateField, expirySource, sortBy, sortDesc, page, pageSize,
  });
  const q = useQuery({
    queryKey: key,
    placeholderData: keepPageData(key),
    queryFn: async () => {
      const res = await batchClient.listBatches({
        productId,
        supplierId,
        manufacturerId,
        onlyInStock,
        query,
        fromUnix: BigInt(fromUnix),
        toUnix: BigInt(toUnix),
        dateField,
        expirySource,
        sortBy,
        sortDesc,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.batches, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

export function useAllBatchesQuery(opts: Omit<BatchesQueryOpts, "page" | "pageSize"> = {}) {
  return useBatchesQuery({ ...opts, pageSize: ALL_LIMIT });
}

// useExpiringSoonCountQuery returns the count of in-stock batches expiring
// within the next `days` (default 30). Drives the Dashboard "expiring soon"
// tile. Uses pageSize=1 so the server replies fast; we read `total` only.
export function useExpiringSoonCountQuery(days = 30) {
  const now = Math.floor(Date.now() / 1000);
  const horizon = now + days * 86400;
  const q = useBatchesQuery({
    onlyInStock: true,
    dateField: "expiry",
    fromUnix: now,
    toUnix: horizon,
    pageSize: 1,
  });
  return { ...q, count: q.total };
}

export type SearchBatchesOpts = {
  productId?: string;
  // Scope current_quantity (and only_in_stock) to a specific warehouse instead
  // of the caller's active one — e.g. the transfer picker scopes to the chosen
  // source warehouse.
  warehouseId?: string;
  // When true, only batches with stock in the scoped warehouse are returned.
  onlyInStock?: boolean;
};

// Imperative search — call directly from <SearchableSelect loadOptions={...}>
// or <BatchSelect>. `productId` scopes to a single product's batches;
// `warehouseId`/`onlyInStock` scope the per-batch availability.
export async function searchBatches(query: string, opts: SearchBatchesOpts = {}) {
  const res = await batchClient.searchBatches({
    query,
    limit: 20,
    productId: opts.productId ?? "",
    warehouseId: opts.warehouseId ?? "",
    onlyInStock: opts.onlyInStock ?? false,
  });
  return res.batches;
}

export function useCreateBatchMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateBatchRequestSchema>) =>
      batchClient.createBatch(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: batchKeys.all }),
  });
}

export function useUpdateBatchMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdateBatchRequestSchema>) =>
      batchClient.updateBatch(req),
    onSuccess: () => qc.invalidateQueries({ queryKey: batchKeys.all }),
  });
}

// Bulk opening-stock import (first-time offline migration). Invalidates the
// batches list + any stock-level reads so the active-warehouse qty refreshes.
export function useImportStockMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ImportStockRequestSchema>) =>
      batchClient.importStock(req),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: batchKeys.all });
      qc.invalidateQueries({ queryKey: ["stock"] });
    },
  });
}

// Correct (or confirm) a lot's expiry. Invalidates every batch read (the list,
// the product's Batches tab, this lot's history) and the purchasing reads,
// since the receipt line's copy of the expiry moves with the lot.
export function useSetBatchExpiryMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof SetBatchExpiryRequestSchema>) => batchClient.setBatchExpiry(req),
    meta: { silentError: true }, // the dialog routes tokens onto its fields
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: batchKeys.all });
      void qc.invalidateQueries({ queryKey: ["purchasing"] });
    },
  });
}

// One lot's expiry corrections, newest first. Paginated like every List*;
// `enabled` lets a closed dialog skip the fetch.
export function useBatchExpiryChangesQuery(
  batchId: string,
  { page = 0, pageSize = 5, enabled = true }: { page?: number; pageSize?: number; enabled?: boolean } = {},
) {
  const key = batchKeys.expiryChanges(batchId, page, pageSize);
  const q = useQuery({
    queryKey: key,
    placeholderData: keepPageData(key),
    enabled: enabled && batchId !== "",
    queryFn: async () => {
      const res = await batchClient.listBatchExpiryChanges({ batchId, limit: pageSize, offset: page * pageSize });
      return { rows: res.changes, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}
