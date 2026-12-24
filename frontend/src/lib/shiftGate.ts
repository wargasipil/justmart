// "Wajib buka kasir" at the old till (/lama, v2.0.3). The cash drawers and
// shifts are opened in the new screens (Kasir -> Buka kasir); this till only
// reads them. A PC remembers its drawer per warehouse under the same
// localStorage key the new Kasir writes (frontend_v2 core/routes/shifts/
// model.ts DRAWER_KEY), so both screens on one PC use the same drawer. Pure,
// unit-tested.

export const DRAWER_KEY = "justmart_pos_drawer";

// savedDrawerId is this PC's drawer in a warehouse ("" = none chosen: the
// server gives the warehouse's first drawer).
export function savedDrawerId(storage: Pick<Storage, "getItem">, warehouseId: string): string {
  try {
    const v = JSON.parse(storage.getItem(DRAWER_KEY) ?? "{}") as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return "";
    const id = (v as Record<string, unknown>)[warehouseId];
    return typeof id === "string" ? id : "";
  } catch {
    return "";
  }
}

export interface ShiftGate {
  // The open shift a sale books into ("" = none).
  shiftId: string;
  // The till cannot finish a sale: "Wajib buka kasir" is on and no shift is
  // open on this PC's drawer.
  blocked: boolean;
  drawerName: string;
}

// shiftGate reads GetCurrentShift's answer (undefined while loading or when
// it failed: never blocks, the server still refuses with shift.required).
export function shiftGate(res: { requireShift: boolean; shift?: { id: string }; drawer?: { name: string } } | undefined): ShiftGate {
  if (!res) return { shiftId: "", blocked: false, drawerName: "" };
  const shiftId = res.shift?.id ?? "";
  return { shiftId, blocked: res.requireShift && !shiftId, drawerName: res.drawer?.name ?? "" };
}

// NEW_KASIR is the new screens' Kasir (outside /lama), where Buka kasir is.
export const NEW_KASIR = "/pos";
