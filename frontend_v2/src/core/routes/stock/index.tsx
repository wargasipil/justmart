import type { RouteObject } from "react-router";

import CountPage from "./CountPage";
import { BatchesPage, MovementsPage, StocktakeListPage } from "./pages";

// F3 stock: Batch, Mutasi stok and Stok opname (OWNER + PHARMACIST; the
// router's page gates), plus the panels the warehouse detail page embeds
// (the same views, scoped to one warehouse).
export const batchesRoutes: RouteObject[] = [{ path: "inventory/batches", element: <BatchesPage /> }];
export const movementsRoutes: RouteObject[] = [{ path: "inventory/movements", element: <MovementsPage /> }];
export const stocktakeRoutes: RouteObject[] = [
  { path: "inventory/stocktake", element: <StocktakeListPage /> },
  { path: "inventory/stocktake/:id", element: <CountPage /> },
];

export { BatchesPanel, MovementsPanel, StocktakePanel, type WarehousePanelProps } from "./panels";
