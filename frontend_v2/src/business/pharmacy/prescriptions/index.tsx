import type { RouteObject } from "react-router";

import RxDetailPage from "./RxDetailPage";
import RxFormPage from "./RxFormPage";
import RxListPage from "./RxListPage";

// Resep (pharmacy mode; owner, admin, apoteker: the router's page gate): the
// list, one prescription as a document, and the form for a new one or an
// edit. "Tebus di kasir" opens the cashier with it attached.
export const routes: RouteObject[] = [
  { path: "prescriptions", element: <RxListPage /> },
  { path: "prescriptions/new", element: <RxFormPage /> },
  { path: "prescriptions/:id", element: <RxDetailPage /> },
  { path: "prescriptions/:id/edit", element: <RxFormPage /> },
];
