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
