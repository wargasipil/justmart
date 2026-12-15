import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { GetStocktakeResponse, StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { stockClient, stocktakeClient } from "../../lib/clients";
import { warehouseCall } from "../../lib/warehouse";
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
