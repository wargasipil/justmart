import type { RouteObject } from "react-router";

import BalanceSheetPage from "./BalanceSheetPage";
import CashFlowPage from "./CashFlowPage";
import EquityPage from "./EquityPage";
import NotesPage from "./NotesPage";
import ProfitLossPage from "./ProfitLossPage";

// The SAK EMKM financial statements under "Laporan" (OWNER + PHARMACIST; the
// router's page gate), all on FinancialStatementService. Wired by the parent.
export const balanceSheetRoutes: RouteObject[] = [{ path: "reports/balance-sheet", element: <BalanceSheetPage /> }];
export const profitLossRoutes: RouteObject[] = [{ path: "reports/profit-loss", element: <ProfitLossPage /> }];
export const cashFlowRoutes: RouteObject[] = [{ path: "reports/cash-flow", element: <CashFlowPage /> }];
export const equityRoutes: RouteObject[] = [{ path: "reports/equity", element: <EquityPage /> }];
export const notesRoutes: RouteObject[] = [{ path: "reports/notes", element: <NotesPage /> }];
