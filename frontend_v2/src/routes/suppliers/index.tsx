import type { RouteObject } from "react-router";

import SupplierDetailPage from "./SupplierDetailPage";
import SuppliersPage from "./SuppliersPage";

// Pemasok (OWNER + PHARMACIST; the router's page gate). Wired by the parent.
export const routes: RouteObject[] = [
  { path: "inventory/suppliers", element: <SuppliersPage /> },
  { path: "inventory/suppliers/:id", element: <SupplierDetailPage /> },
];
