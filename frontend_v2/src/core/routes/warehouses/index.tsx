import type { RouteObject } from "react-router";

import WarehouseDetailPage from "./WarehouseDetailPage";
import WarehousesPage from "./WarehousesPage";

// Gudang (OWNER; the router's page gate): the list and one warehouse's page.
export const routes: RouteObject[] = [
  { path: "warehouses", element: <WarehousesPage /> },
  { path: "warehouses/:id", element: <WarehouseDetailPage /> },
];
