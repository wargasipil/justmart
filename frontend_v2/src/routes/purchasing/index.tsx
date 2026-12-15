import type { RouteObject } from "react-router";

import PoDetailPage from "./PoDetailPage";
import PoFormPage from "./PoFormPage";
import PurchasingPage from "./PurchasingPage";

// Restok (OWNER + PHARMACIST; the router's page gate): the list, one order as
// a document, and the form for a new order (also Duplikat and Saran restok)
// or a draft. Terima barang, Bayar, Retur barang and Batalkan penerimaan are
// dialogs on the list and the order's page. The supplier ledger lives on the
// supplier's page (Tagihan).
export const routes: RouteObject[] = [
  { path: "purchasing", element: <PurchasingPage /> },
  { path: "purchasing/new", element: <PoFormPage /> },
  { path: "purchasing/:id", element: <PoDetailPage /> },
  { path: "purchasing/:id/edit", element: <PoFormPage /> },
];
