import type { RouteObject } from "react-router";

import PosPage from "../../core/routes/pos/PosPage";
import { routes as prescriptionRoutes } from "./prescriptions";

// The pharmacy pack's screens: Resep inside the shell, and the Kasir as a
// full-screen work route (core's shared cashier; its prescription gate is on
// because the pack's features say so).
export const routes: Record<string, RouteObject[]> = { prescriptions: prescriptionRoutes };

export const workRoutes: Record<string, RouteObject[]> = { pos: [{ path: "pos", element: <PosPage /> }] };
