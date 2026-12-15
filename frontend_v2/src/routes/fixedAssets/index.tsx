import type { RouteObject } from "react-router";

import FixedAssetsPage from "./FixedAssetsPage";

// Aset tetap under "Laporan" (OWNER + PHARMACIST; the router's page gate; the
// writes are the owner's). Wired by the parent.
export const routes: RouteObject[] = [{ path: "reports/fixed-assets", element: <FixedAssetsPage /> }];
