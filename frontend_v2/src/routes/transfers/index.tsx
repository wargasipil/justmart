import type { RouteObject } from "react-router";

import RequestDetailPage from "./RequestDetailPage";
import TransferDetailPage from "./TransferDetailPage";
import TransfersPage from "./TransfersPage";

// Pindah stok (every role since F3b; the list shows owner/admin the
// transfers and everyone the transfer REQUESTS they may see): the list, one
// transfer and one request as documents. The form ("Pindahkan stok") is a
// dialog opened from here and from the warehouse pages (useTransferDialog);
// a cashier or apoteker can only save it as a request.
export const routes: RouteObject[] = [
  { path: "inventory/transfers", element: <TransfersPage /> },
  { path: "inventory/transfers/requests/:id", element: <RequestDetailPage /> },
  { path: "inventory/transfers/:id", element: <TransferDetailPage /> },
];
