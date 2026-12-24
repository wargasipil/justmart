import type { RouteObject } from "react-router";

import ReturnDetailPage from "./ReturnDetailPage";
import ReturnFormPage from "./ReturnFormPage";
import ReturnsListPage from "./ReturnsListPage";

// Retur ke pemasok (card RT2; OWNER + PHARMACIST, the router's page gate and
// the server's role list): the list, the form made from picked lots (or a
// restock order's delivered lots), one return as a document.
export const routes: RouteObject[] = [
  { path: "supplier-returns", element: <ReturnsListPage /> },
  { path: "supplier-returns/new", element: <ReturnFormPage /> },
  { path: "supplier-returns/:id", element: <ReturnDetailPage /> },
];
