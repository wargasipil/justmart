// Dapur's server reads and writes (card R8). The kitchen screen refreshes
// every 5 s and the Siap list every 10 s (LAN, no push channel); every
// write refreshes both, the order's tickets and the floor.
import { createClient } from "@connectrpc/connect";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { type KitchenSettings, KitchenService, TicketStatus } from "@gen/pos_iface/v1/kitchen_pb";

import { transport } from "../../../core/lib/transport";
import { activeWarehouseId } from "../../../core/lib/warehouse";

export const kitchenClient = createClient(KitchenService, transport);

const KEY = ["kitchen"] as const;

export function useKitchenSetup() {
  return useQuery({
    queryKey: [...KEY, "setup", activeWarehouseId()],
    queryFn: () => kitchenClient.getKitchenSetup({}),
    staleTime: 30_000,
  });
}

export function useTickets(stationId: string, done = false) {
  return useQuery({
    queryKey: [...KEY, "tickets", activeWarehouseId(), stationId, done],
    queryFn: () => kitchenClient.listTickets({ stationId, status: done ? TicketStatus.DONE : TicketStatus.OPEN, limit: done ? 30 : 200 }),
    refetchInterval: done ? undefined : 5_000,
    staleTime: 2_000,
  });
}

export function useSaleTickets(saleId: string) {
  return useQuery({
    queryKey: [...KEY, "sale", saleId],
    queryFn: () => kitchenClient.listSaleTickets({ saleId }),
    enabled: !!saleId,
    refetchInterval: 10_000,
  });
}

export function useReady(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "ready", activeWarehouseId()],
    queryFn: async () => (await kitchenClient.listReady({})).orders,
    enabled,
    refetchInterval: 10_000,
    staleTime: 5_000,
    meta: { silentError: true },
  });
}

export function useVoidLog(fromUnix: number, page: number, pageSize: number) {
  return useQuery({
    queryKey: [...KEY, "voids", activeWarehouseId(), fromUnix, page, pageSize],
    queryFn: () => kitchenClient.listVoidLog({ fromUnix: BigInt(fromUnix), limit: pageSize, offset: page * pageSize }),
    placeholderData: (prev) => prev,
  });
}

// useVoidCount: a period's BATAL count for its chip.
export function useVoidCount(fromUnix: number) {
  return useQuery({
    queryKey: [...KEY, "voids", "count", activeWarehouseId(), fromUnix],
    queryFn: async () => (await kitchenClient.listVoidLog({ fromUnix: BigInt(fromUnix), limit: 1 })).total,
  });
}

// useKitchenWrite wraps a write: everything kitchen-side and the floor (Siap
// on the table cards) and the open orders (Di dapur / Siap) refresh.
function useKitchenWrite<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    meta: { silentError: true },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ["tables"] });
      void qc.invalidateQueries({ queryKey: ["pos", "open"] });
      void qc.invalidateQueries({ queryKey: ["orders"] });
    },
  });
}

export const useFinish = () => useKitchenWrite((id: string) => kitchenClient.finishTicket({ id }));
export const useReopen = () => useKitchenWrite((id: string) => kitchenClient.reopenTicket({ id }));
export const useStrike = () => useKitchenWrite((v: { lineId: string; struck: boolean }) => kitchenClient.strikeLine(v));
export const useReprint = () => useKitchenWrite((id: string) => kitchenClient.reprintTicket({ id }));
export const useMarkServed = () => useKitchenWrite((saleId: string) => kitchenClient.markServed({ saleId }));
export const useSetKitchenSettings = () => useKitchenWrite((settings: KitchenSettings) => kitchenClient.setKitchenSettings({ settings }));
export const useSetProductStation = () => useKitchenWrite((v: { productId: string; stationId: string }) => kitchenClient.setProductStation(v));
export const useCreateStation = () => useKitchenWrite((v: Parameters<typeof kitchenClient.createStation>[0]) => kitchenClient.createStation(v));
export const useUpdateStation = () => useKitchenWrite((v: Parameters<typeof kitchenClient.updateStation>[0]) => kitchenClient.updateStation(v));
export const useDeleteStation = () => useKitchenWrite((id: string) => kitchenClient.deleteStation({ id }));
