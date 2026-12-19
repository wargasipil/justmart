import type { RouteObject } from "react-router";

import ShiftReportPage from "./ShiftReportPage";
import ShiftsPage from "./ShiftsPage";

// Buka / Tutup kasir (card R4): the shift history (managers) and one shift's
// report (the till roles too: it opens right after Tutup kasir). The windows
// themselves live on the Kasir (parts/TillShift).
export const routes: RouteObject[] = [{ path: "shifts", element: <ShiftsPage /> }];
export const reportRoutes: RouteObject[] = [{ path: "shifts/report/:id", element: <ShiftReportPage /> }];
