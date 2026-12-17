import { useSyncExternalStore } from "react";

import { WAREHOUSE_KEY } from "./transport";

// The backend scopes stock reads (batches, movements, stock levels, product
// ready stock, stocktakes) to the X-Warehouse-Id header. The transport sends
// the ACTIVE warehouse (localStorage) on every call; a page that shows a
// DIFFERENT warehouse (a warehouse detail page, a warehouse filter) passes
// these call options instead, so the shared active warehouse never changes
// behind the user's back:
//
//   batchClient.listBatches(req, warehouseCall(id))
//
// The per-call header wins: the interceptor only sets the header when the
// call did not (see transport.ts).
export function warehouseCall(warehouseId: string | undefined): { headers?: Record<string, string> } {
  return warehouseId ? { headers: { "X-Warehouse-Id": warehouseId } } : {};
}

// activeWarehouseId is the warehouse the transport sends when a call names
// none ("" = the server falls back to the user's default, then MAIN).
export function activeWarehouseId(): string {
  return localStorage.getItem(WAREHOUSE_KEY) ?? "";
}

// ---- The active warehouse as a store ----
// The active warehouse is a SESSION choice (San, 2026-12-15): signing in
// starts at the user's default warehouse (saved on the server, set in Profil
// or by the owner in Pengguna), and the top bar's switcher changes it for this
// session only, never the default. Everything that shows it (the top bar, the
// dashboard, the cashier) reads it through this store, so a switch anywhere
// shows everywhere.

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(l: () => void) {
  listeners.add(l);
  // Another tab switching warehouses changes the same key.
  const onStorage = (e: StorageEvent) => {
    if (e.key === WAREHOUSE_KEY) l();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

// setActiveWarehouse makes `id` the warehouse every call sends ("" clears it,
// so the session falls back to the user's default).
export function setActiveWarehouse(id: string) {
  if (id) localStorage.setItem(WAREHOUSE_KEY, id);
  else localStorage.removeItem(WAREHOUSE_KEY);
  emit();
}

export function useActiveWarehouse(): string {
  return useSyncExternalStore(subscribe, activeWarehouseId, () => "");
}

export interface MemberWarehouse {
  id: string;
  isDefault: boolean;
}

// resolveActive is the warehouse a session works in: the one it picked (if the
// user still belongs to it), else the user's default membership, else the
// first. "" when the user has none.
export function resolveActive(list: readonly MemberWarehouse[], picked: string | null): string {
  return (list.find((w) => w.id === picked) ?? list.find((w) => w.isDefault) ?? list[0])?.id ?? "";
}
