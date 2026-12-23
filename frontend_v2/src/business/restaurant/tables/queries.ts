// The Meja screen's server reads and writes (card R7). The floor refreshes
// every 15 s (waiters and the till work the same tables) and after every
// action; a table's bills live under ["tables", "table", id].
import { createClient } from "@connectrpc/connect";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notify } from "../../../core/lib/notify";
import { useTranslation } from "react-i18next";

import { TableService } from "@gen/pos_iface/v1/table_pb";
import type { TenderMethod } from "@gen/pos_iface/v1/sale_pb";

import { saleClient } from "../../../core/lib/clients";
import { serverFieldError } from "../../../core/lib/formErrors";
import { transport } from "../../../core/lib/transport";
import { activeWarehouseId } from "../../../core/lib/warehouse";

export const tableClient = createClient(TableService, transport);

export const MT = "pack.restaurant.tables.";

export function useFloor() {
  return useQuery({
    queryKey: ["tables", "floor", activeWarehouseId()],
    queryFn: () => tableClient.getFloor({}),
    refetchInterval: 15_000,
    staleTime: 5_000,
  });
}

export function useTable(tableId: string) {
  return useQuery({
    queryKey: ["tables", "table", tableId],
    queryFn: () => tableClient.getTable({ tableId }),
    enabled: !!tableId,
    refetchInterval: 15_000,
    staleTime: 5_000,
  });
}

// useFloorAction wraps a floor write: refresh the floor and the tables, a
// failure says why.
function useFloorAction<V, R>(fn: (v: V) => Promise<R>, failKey: string) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["tables"] });
      void qc.invalidateQueries({ queryKey: ["pos", "open"] });
    },
    onError: (err) => notify.failed({ title: t(`${MT}${failKey}`), description: serverFieldError(err).message, error: err }),
  });
}

export const useOpenTable = () => useFloorAction((v: { tableId: string; guestCount: number }) => tableClient.openTable(v), "failed");
export const useSetGuests = () => useFloorAction((v: { tableId: string; guestCount: number }) => tableClient.setGuests(v), "failed");
export const useMoveTable = () => useFloorAction((v: { fromTableId: string; toTableId: string }) => tableClient.moveTable(v), "moveFailed");
export const useMergeTables = () => useFloorAction((v: { fromTableId: string; intoTableId: string }) => tableClient.mergeTables(v), "mergeFailed");
export const useSplitBill = () =>
  useFloorAction((v: { saleId: string; lines: { itemId: string; qty: number }[]; intoSaleId?: string }) => tableClient.splitBill(v), "splitFailed");
export const useSplitEqual = () => useFloorAction((v: { saleId: string; parts: number }) => tableClient.splitEqual(v), "splitFailed");
export const useRequestBill = () => useFloorAction((v: { saleId: string }) => tableClient.requestBill(v), "failed");
export const useCloseTable = () => useFloorAction((v: { tableId: string }) => tableClient.closeTable(v), "failed");

// Paying: a whole bill with one method (CompleteSale, one tender) or the next
// part of a Bagi rata bill (PayBillPart). The till's figures refresh too.
export function usePayBill() {
  const qc = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: async (v: { saleId: string; part: boolean; method: TenderMethod; amount: bigint; received: bigint; shiftId: string }) => {
      if (v.part) {
        const r = await saleClient.payBillPart({ saleId: v.saleId, method: v.method, received: v.received, shiftId: v.shiftId });
        return { sale: r.sale, change: r.change, completed: r.completed };
      }
      const r = await saleClient.completeSale({ saleId: v.saleId, tenders: [{ method: v.method, amount: v.amount, received: v.received }], shiftId: v.shiftId });
      return { sale: r.sale, change: v.received > v.amount ? v.received - v.amount : 0n, completed: true };
    },
    onSettled: () => {
      for (const key of [["tables"], ["orders"], ["pos"], ["money"], ["reports"], ["shifts"], ["stock"]]) void qc.invalidateQueries({ queryKey: key });
    },
    onError: (err) => notify.failed({ title: t(`${MT}payFailed`), description: serverFieldError(err).message, error: err }),
  });
}

// ---- Pengaturan > Meja & area (managers) ----
function useSetupAction<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => void qc.invalidateQueries({ queryKey: ["tables"] }) });
}
export const useCreateArea = () => useSetupAction((v: { name: string }) => tableClient.createArea(v));
export const useUpdateArea = () => useSetupAction((v: { id: string; name: string; sortOrder?: number }) => tableClient.updateArea(v));
export const useDeleteArea = () => useSetupAction((v: { id: string }) => tableClient.deleteArea(v));
export const useCreateTable = () => useSetupAction((v: { areaId: string; name: string; seats: number }) => tableClient.createTable(v));
export const useUpdateTable = () => useSetupAction((v: { id: string; areaId: string; name: string; seats: number }) => tableClient.updateTable(v));
export const useDeleteTable = () => useSetupAction((v: { id: string }) => tableClient.deleteTable(v));
export const useSetTableSettings = () => useSetupAction((v: { openTooLongMinutes: number }) => tableClient.setTableSettings(v));
