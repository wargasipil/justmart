import type { RouteObject } from "react-router";

import AccountDetailPage from "./AccountDetailPage";
import CashBankPage from "./CashBankPage";
import CategoriesPage from "./CategoriesPage";

// Kas & bank (OWNER + PHARMACIST; the router's page gate). Wired by the
// parent. `cash-bank/categories` (Kategori transaksi) ranks above
// `cash-bank/:id`.
export const routes: RouteObject[] = [
  { path: "cash-bank", element: <CashBankPage /> },
  { path: "cash-bank/categories", element: <CategoriesPage /> },
  { path: "cash-bank/:id", element: <AccountDetailPage /> },
];
