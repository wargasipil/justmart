import type { RouteObject } from "react-router";

import TaxPage from "./TaxPage";

// Pajak (PPh Final UMKM) under "Laporan" (OWNER + PHARMACIST; the router's
// page gate; the writes are the owner's). Wired by the parent.
export const routes: RouteObject[] = [{ path: "reports/tax", element: <TaxPage /> }];
