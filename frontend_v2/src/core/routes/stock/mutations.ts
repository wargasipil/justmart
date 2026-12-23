import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { ExpirySource } from "@gen/inventory_iface/v1/batch_pb";
import type { GetStocktakeResponse, StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { batchClient, stockClient, stocktakeClient } from "../../lib/clients";
import { warehouseCall } from "../../lib/warehouse";
import { adjustRequest } from "./model/adjust";
import { writeOffRequest } from "./model/dispose";

// The stock screens' writes. A stock change refreshes every stock list and
// the other screens that show stock (products, product detail, warehouse
// stats, transfers). Mutations run inside a kit dialog report their failure
// there (meta.silentError).

function useInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      ["stock", "products", "productDetail", "warehouses", "transfers"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
}

export interface WriteOffInput {
  warehouseId: string;
  batchId: string;
  qty: number;
  kindLabel: string;
  note: string;
}

// Musnahkan: a WRITE_OFF movement in the lot's warehouse.
export function useWriteOff() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: WriteOffInput) =>
      stockClient.recordMovement(writeOffRequest(v.batchId, v.qty, v.kindLabel, v.note), warehouseCall(v.warehouseId)),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export interface StartInput {
  warehouseId: string;
  name: string;
  addAll: boolean;
}

// Start an opname in a warehouse, then (optionally) put every lot in stock
// there on it.
export function useStartStocktake() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (v: StartInput) => {
      const res = await stocktakeClient.startStocktake({ name: v.name }, warehouseCall(v.warehouseId));
      const session = res.session!;
      if (v.addAll) await stocktakeClient.addAllInStockBatches({ sessionId: session.id }, warehouseCall(v.warehouseId));
      return session;
    },
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// A line's change goes straight into the cached opname, so the sheet does
// not refetch every line per keystroke.
function usePutLine(sessionId: string) {
  const qc = useQueryClient();
  return (line: StocktakeLine | undefined) => {
    if (!line) return;
    qc.setQueryData<{ session: GetStocktakeResponse["session"]; lines: StocktakeLine[] }>(["stock", "stocktake", sessionId], (old) =>
      old ? { ...old, lines: old.lines.map((l) => (l.id === line.id ? line : l)) } : old,
    );
  };
}

export function useRecordCount(sessionId: string) {
  const put = usePutLine(sessionId);
  return useMutation({
    mutationFn: async (v: { lineId: string; countedQty: number }) => (await stocktakeClient.recordCount(v)).line,
    onSuccess: put,
  });
}

export function useSetDisposition(sessionId: string) {
  const put = usePutLine(sessionId);
  return useMutation({
    mutationFn: async (v: { lineId: string; disposition: string; writeOffKind: string; dispositionNote: string }) =>
      (await stocktakeClient.setLineDisposition(v)).line,
    onSuccess: put,
    meta: { silentError: true },
  });
}

export function useRemoveLine(sessionId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (lineId: string) => stocktakeClient.removeLine({ lineId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stock", "stocktake", sessionId] }),
    meta: { silentError: true },
  });
}

export function useCompleteStocktake() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (sessionId: string) => stocktakeClient.completeStocktake({ sessionId }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export function useVoidStocktake() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (sessionId: string) => stocktakeClient.voidStocktake({ sessionId }),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

export interface CreateBatchInput {
  warehouseId: string;
  productId: string;
  supplierId: string;
  manufacturerId: string;
  batchNumber: string;
  expiryDate: string; // YYYY-MM-DD, "" with source NONE
  expirySource: ExpirySource;
  costPrice: number; // per base unit (0 when packCostPrice is set)
  packCostPrice: number; // per productUnitId, exactly as typed (0 = none)
  productUnitId: string; // the unit quantity and pack price were counted in ("" = base)
  receivedAt: string; // YYYY-MM-DD
  quantity: number; // base units
}

// Tambah batch: a lot entered by hand (CreateBatch), its stock arriving in the
// chosen warehouse as a PURCHASE movement.
export function useCreateBatch() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: CreateBatchInput) =>
      batchClient.createBatch(
        {
          productId: v.productId,
          supplierId: v.supplierId,
          manufacturerId: v.manufacturerId,
          batchNumber: v.batchNumber,
          expiryDate: v.expiryDate,
          expirySource: v.expirySource,
          costPrice: BigInt(v.costPrice),
          packCostPrice: BigInt(v.packCostPrice),
          productUnitId: v.productUnitId,
          receivedAt: v.receivedAt,
          initialQuantity: BigInt(v.quantity),
        },
        warehouseCall(v.warehouseId),
      ),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Koreksi stok: an ADJUSTMENT (+ or -) on one lot in one warehouse, with the
// reason on the movement.
export function useAdjustStock() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: (v: { warehouseId: string; batchId: string; qty: number; reason: string }) =>
      stockClient.recordMovement(adjustRequest(v.batchId, v.qty, v.reason), warehouseCall(v.warehouseId)),
    onSuccess: () => invalidate(),
    meta: { silentError: true },
  });
}

// Opname: put more lots on a running count (also lots the ledger shows as
// empty there: found on the shelf), or every lot in stock at once.
export function useAddLotsToCount(sessionId: string, warehouseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (batchIds: string[]) => stocktakeClient.addBatchesToSession({ sessionId, batchIds }, warehouseCall(warehouseId)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stock", "stocktake", sessionId] }),
    meta: { silentError: true },
  });
}

export function useAddAllToCount(sessionId: string, warehouseId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => stocktakeClient.addAllInStockBatches({ sessionId }, warehouseCall(warehouseId)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stock", "stocktake", sessionId] }),
    meta: { silentError: true },
  });
}
