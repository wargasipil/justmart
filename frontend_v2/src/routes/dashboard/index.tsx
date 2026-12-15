import type { RouteObject } from "react-router";
import { Navigate } from "react-router";

import DashboardPage from "./DashboardPage";

// Dasbor (every role, one view per role).
export const routes: RouteObject[] = [{ index: true, element: <DashboardPage /> }];

// "Kinerja saya" (cashier, apoteker) folds into the cashier's dashboard with a
// longer period (design D8): its old link opens the dashboard on 7 days.
export const myPerformanceRoutes: RouteObject[] = [
  { path: "my-performance/*", element: <Navigate to="/?period=week" replace /> },
];
