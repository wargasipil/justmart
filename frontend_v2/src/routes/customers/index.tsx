import type { RouteObject } from "react-router";

import CustomerDetailPage from "./CustomerDetailPage";
import CustomersPage from "./CustomersPage";

// Pelanggan (every role; edit / archive controls are OWNER + PHARMACIST).
export const routes: RouteObject[] = [
  { path: "customers", element: <CustomersPage /> },
  { path: "customers/:id", element: <CustomerDetailPage /> },
];
