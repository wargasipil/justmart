import type { RouteObject } from "react-router";

import ManufacturerDetail from "./ManufacturerDetail";
import ManufacturersList from "./ManufacturersList";

// Pabrik: the list and one manufacturer's page (manager pages; the router's
// role gate covers both).
export const routes: RouteObject[] = [
  { path: "inventory/manufacturers", element: <ManufacturersList /> },
  { path: "inventory/manufacturers/:id", element: <ManufacturerDetail /> },
];
