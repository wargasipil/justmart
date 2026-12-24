// The old till's shift (/lama, v2.0.3): which open shift a sale books into
// and whether "Wajib buka kasir" blocks the till. Asked again when the tab
// gets focus and every 15 s, so a shift opened in the new Kasir (another tab)
// unblocks this one without a reload.
import { useQuery } from "@tanstack/react-query";

import { shiftClient } from "../../lib/clients";
import { savedDrawerId, shiftGate, type ShiftGate } from "../../lib/shiftGate";

export function usePosShift(warehouseId: string): ShiftGate & { loading: boolean } {
  const q = useQuery({
    queryKey: ["pos", "currentShift", warehouseId],
    queryFn: async () => {
      const drawerId = savedDrawerId(localStorage, warehouseId);
      try {
        return await shiftClient.getCurrentShift({ drawerId });
      } catch (err) {
        // A drawer remembered from before (archived, or another warehouse's):
        // ask for the warehouse's first drawer instead.
        if (!drawerId) throw err;
        return await shiftClient.getCurrentShift({ drawerId: "" });
      }
    },
    enabled: !!warehouseId,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    meta: { silentError: true },
  });
  return { ...shiftGate(q.data), loading: q.isLoading };
}
