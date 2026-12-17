import type { RouteObject } from "react-router";

import AgreementsPage from "./AgreementsPage";
import NewAgreementPage from "./NewAgreementPage";

// Kesepakatan harga (OWNER + PHARMACIST; the router's page gate, the same
// roles as every PriceAgreementService RPC).
export const routes: RouteObject[] = [
  { path: "inventory/price-agreements", element: <AgreementsPage /> },
  { path: "inventory/price-agreements/new", element: <NewAgreementPage /> },
];
