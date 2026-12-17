import type { RouteObject } from "react-router";

import PosPage from "../../core/routes/pos/PosPage";

// The retail pack's screens: no pages of its own yet, and the Kasir as a
// full-screen work route (core's shared cashier).
export const routes: Record<string, RouteObject[]> = {};

export const workRoutes: Record<string, RouteObject[]> = { pos: [{ path: "pos", element: <PosPage /> }] };
