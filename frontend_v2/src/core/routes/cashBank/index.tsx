import type { RouteObject } from "react-router";

import AccountDetailPage from "./AccountDetailPage";
import CashBankPage from "./CashBankPage";
import CategoriesPage from "./CategoriesPage";
import RecapPage from "./RecapPage";

// Kas & bank (OWNER + PHARMACIST; the router's page gate). Wired by the
// parent. `cash-bank/categories` (Kategori transaksi) and `cash-bank/recap`
// (Rekap) rank above `cash-bank/:id`.
export const routes: RouteObject[] = [
  { path: "cash-bank", element: <CashBankPage /> },
  { path: "cash-bank/categories", element: <CategoriesPage /> },
  { path: "cash-bank/recap", element: <RecapPage /> },
  { path: "cash-bank/:id", element: <AccountDetailPage /> },
];
