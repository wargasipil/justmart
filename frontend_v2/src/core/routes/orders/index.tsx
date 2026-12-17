import type { RouteObject } from "react-router";

import OrderDetailPage from "./OrderDetailPage";
import OrdersPage from "./OrdersPage";

// Pesanan (every role; the server scopes a cashier to their own sales): the
// history list and one sale as a document.
export const routes: RouteObject[] = [
  { path: "orders", element: <OrdersPage /> },
  { path: "orders/:id", element: <OrderDetailPage /> },
];
