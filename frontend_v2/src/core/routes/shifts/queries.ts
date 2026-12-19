import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { CashMoveDirection, ShiftStatus } from "@gen/pos_iface/v1/shift_pb";

import { shiftClient } from "../../lib/clients";
import { useActiveWarehouse } from "../../lib/warehouse";
import { moneyKeys } from "../cashBank/queries";
import { savedDrawer, saveDrawer } from "./model";

// Buka / Tutup kasir's server state; keys start with "shifts". Every write
// invalidates them all, and the money queries (Kas & bank) since kas masuk /
// keluar and the difference post there.

export const shiftKeys = {
  all: ["shifts"] as const,
  current: (warehouse: string, drawer: string) => ["shifts", "current", warehouse, drawer] as const,
  one: (id: string) => ["shifts", "one", id] as const,
  list: (v: object) => ["shifts", "list", v] as const,
  drawers: (warehouse: string, inactive: boolean) => ["shifts", "drawers", warehouse, inactive] as const,
  settings: ["shifts", "settings"] as const,
};

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: shiftKeys.all });
    void qc.invalidateQueries({ queryKey: moneyKeys.all });
    // Keuangan books it from the event a moment later: read again then.
    setTimeout(() => void qc.invalidateQueries({ queryKey: moneyKeys.all }), 2_000);
    void qc.invalidateQueries({ queryKey: ["bell"] });
  };
}

// useTillShift is this PC's drawer in the active warehouse and its shift. The
// drawer the server answers with (its first one when none is saved) is
// remembered on this PC.
export function useTillShift(enabled = true) {
  const warehouse = useActiveWarehouse();
  const drawer = savedDrawer(warehouse);
  const q = useQuery({
    queryKey: shiftKeys.current(warehouse, drawer),
    queryFn: async () => {
      try {
        const res = await shiftClient.getCurrentShift({ drawerId: drawer });
        if (res.drawer && res.drawer.id !== drawer) saveDrawer(warehouse, res.drawer.id);
        return res;
      } catch (err) {
        // A saved drawer that is gone (removed, another warehouse): forget it
        // and ask for the warehouse's first one.
        if (!drawer) throw err;
        saveDrawer(warehouse, "");
        const res = await shiftClient.getCurrentShift({ drawerId: "" });
        if (res.drawer) saveDrawer(warehouse, res.drawer.id);
        return res;
      }
    },
    enabled: enabled && !!warehouse,
    staleTime: 15_000,
    meta: { silentError: true },
  });
  return { ...q, warehouse };
}

export function useShift(id: string) {
  return useQuery({ queryKey: shiftKeys.one(id), queryFn: async () => (await shiftClient.getShift({ id })).shift!, enabled: !!id });
}

export function useShifts(v: { status: ShiftStatus; page: number; pageSize: number; drawerId?: string }) {
  const warehouse = useActiveWarehouse();
  return useQuery({
    queryKey: shiftKeys.list({ ...v, warehouse }),
    queryFn: async () => {
      const res = await shiftClient.listShifts({ status: v.status, drawerId: v.drawerId ?? "", limit: v.pageSize, offset: v.page * v.pageSize });
      return { rows: res.shifts, total: res.total };
    },
    placeholderData: keepPreviousData,
  });
}

export function useDrawers(includeInactive = false) {
  const warehouse = useActiveWarehouse();
  return useQuery({
    queryKey: shiftKeys.drawers(warehouse, includeInactive),
    queryFn: async () => {
      const res = await shiftClient.listDrawers({ includeInactive, limit: 1000 });
      return { rows: res.drawers, total: res.total };
    },
    enabled: !!warehouse,
  });
}

export function useShiftSettings(enabled = true) {
  return useQuery({
    queryKey: shiftKeys.settings,
    queryFn: async () => (await shiftClient.getShiftSettings({})).requireShift,
    enabled,
    staleTime: 60_000,
  });
}

export function useOpenShift() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (v: { drawerId: string; openingCash: number }) =>
      (await shiftClient.openShift({ drawerId: v.drawerId, openingCash: BigInt(v.openingCash) })).shift!,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useCashMove() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (v: { shiftId: string; out: boolean; amount: number; note: string }) =>
      (
        await shiftClient.recordCashMove({
          shiftId: v.shiftId,
          direction: v.out ? CashMoveDirection.OUT : CashMoveDirection.IN,
          amount: BigInt(v.amount),
          note: v.note,
        })
      ).shift!,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useCloseShift() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (v: { shiftId: string; count: { denomination: bigint; count: number }[]; coins: number; note: string }) =>
      (await shiftClient.closeShift({ shiftId: v.shiftId, count: v.count, coins: BigInt(v.coins), note: v.note })).shift!,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useSaveDrawer() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (v: { id?: string; name: string; active: boolean }) =>
      v.id ? (await shiftClient.updateDrawer({ id: v.id, name: v.name, active: v.active })).drawer! : (await shiftClient.createDrawer({ name: v.name })).drawer!,
    onSuccess: done,
    meta: { silentError: true },
  });
}

export function useSetShiftSettings() {
  const done = useInvalidate();
  return useMutation({
    mutationFn: async (requireShift: boolean) => (await shiftClient.setShiftSettings({ requireShift })).requireShift,
    onSuccess: done,
  });
}

// openShiftIdForRefund: the open shift of this PC's drawer in the given
// warehouse, for a refund / credit payment taken from it ("" = none). Asked
// at the moment of paying, so a shift closed elsewhere is not used.
export async function tillShiftId(warehouseId: string): Promise<string> {
  const drawer = savedDrawer(warehouseId);
  if (!drawer) return "";
  try {
    const res = await shiftClient.getCurrentShift({ drawerId: drawer });
    return res.shift && res.shift.warehouseId === warehouseId ? res.shift.id : "";
  } catch {
    return "";
  }
}
