import { createBrowserRouter, Outlet, type RouteObject } from "react-router";
import { useTranslation } from "react-i18next";

import { routes as cashBankRoutes } from "../routes/cashBank";
import { routes as analyticsRoutes } from "../routes/analytics";
import { routes as categoriesRoutes } from "../routes/categories";
import { routes as customersRoutes } from "../routes/customers";
import { routes as dashboardRoutes, myPerformanceRoutes } from "../routes/dashboard";
import { routes as fixedAssetsRoutes } from "../routes/fixedAssets";
import { routes as manufacturersRoutes } from "../routes/manufacturers";
import { routes as ordersRoutes } from "../routes/orders";
import { routes as priceAgreementsRoutes } from "../routes/priceAgreements";
import { routes as productDetailRoutes } from "../routes/productDetail";
import { routes as productsRoutes } from "../routes/products";
import { routes as profileRoutes } from "../routes/profile";
import { routes as purchasingRoutes } from "../routes/purchasing";
import { balanceSheetRoutes, cashFlowRoutes, equityRoutes, notesRoutes, profitLossRoutes } from "../routes/reports";
import { routes as settingsRoutes } from "../routes/settings";
import { reportRoutes as shiftReportRoutes, routes as shiftsRoutes } from "../routes/shifts";
import { batchesRoutes, movementsRoutes, stocktakeRoutes } from "../routes/stock";
import { routes as suppliersRoutes } from "../routes/suppliers";
import { routes as supplierReturnsRoutes } from "../routes/supplierReturns";
import { routes as taxRoutes } from "../routes/tax";
import { routes as transfersRoutes } from "../routes/transfers";
import { routes as usersRoutes } from "../routes/users";
import { routes as warehousesRoutes } from "../routes/warehouses";
import Login from "../routes/Login";
import ResetPage from "../routes/reset/ResetPage";
import { NotBuilt, NotFound } from "../routes/StatusPages";
import type { Pack } from "../pack/types";
import { NotificationsScreen } from "./Bell";
import { DocumentTitle, PackGuard } from "./Bridges";
import { RequireAuth, RequirePage } from "./guards";
import { legacyRoutes } from "./legacy";
import { pageLabel } from "./menu";
import { pagesOf, type PageDef, type PageKey } from "./pages";
import { Shell } from "./Shell";

// Root sits above every route: the tab title, and the reload when the
// server's business type changed under an open page.
function Root() {
  return (
    <>
      <DocumentTitle />
      <PackGuard />
      <Outlet />
    </>
  );
}

function Placeholder({ page }: { page: PageDef }) {
  const { t } = useTranslation();
  return <NotBuilt title={pageLabel(page, t)} />;
}

// Core's built pages. A pack adds its own pages' routes (and may replace a
// core page's routes) through Pack.routes; every page with no routes gets a
// placeholder at its path behind its role gate.
const CORE_ROUTES: Record<string, RouteObject[]> = {
  // F7: the dashboards (Kinerja saya folds into the cashier's) and Analitik.
  dashboard: dashboardRoutes,
  myPerformance: myPerformanceRoutes,
  analytics: analyticsRoutes,
  // F8: Profil saya and Pengaturan.
  profile: profileRoutes,
  settings: settingsRoutes,
  notifications: [{ path: "notifications", element: <NotificationsScreen /> }],
  // F2: master data. `products/:id` (detail) sits beside the list and the
  // add/edit pages; react-router ranks `products/new` above `products/:id`.
  products: [...productsRoutes, ...productDetailRoutes],
  categories: categoriesRoutes,
  manufacturers: manufacturersRoutes,
  suppliers: suppliersRoutes,
  customers: customersRoutes,
  users: usersRoutes,
  // F6: money and reports (on accounting's Keuangan: Kas & bank, the SAK
  // EMKM statements, Aset tetap and Pajak).
  cashBank: cashBankRoutes,
  balanceSheet: balanceSheetRoutes,
  profitLoss: profitLossRoutes,
  cashFlow: cashFlowRoutes,
  equity: equityRoutes,
  notes: notesRoutes,
  fixedAssets: fixedAssetsRoutes,
  tax: taxRoutes,
  // F3: stock (gudang, batch, mutasi, opname, pindah stok, kesepakatan harga).
  warehouses: warehousesRoutes,
  transfers: transfersRoutes,
  batches: batchesRoutes,
  movements: movementsRoutes,
  stocktake: stocktakeRoutes,
  priceAgreements: priceAgreementsRoutes,
  // F4: restock orders (list, document, form, receive / pay / return dialogs).
  purchasing: purchasingRoutes,
  // RT2: Retur ke pemasok (list, form, document).
  supplierReturns: supplierReturnsRoutes,
  // F5: Pesanan. The cashier (/pos) is a pack work route: Pack.workRoutes.
  orders: ordersRoutes,
  // R4: Buka / Tutup kasir (the history and a shift's report).
  shifts: shiftsRoutes,
  shiftReport: shiftReportRoutes,
};

// buildRoutes is the app's route tree for ONE pack: core's routes plus the
// pack's, never another pack's (its URLs fall through to "not found").
export function buildRoutes(pack: Pack): RouteObject[] {
  const pages = pagesOf(pack);
  const shellRoutes: Record<string, RouteObject[]> = { ...CORE_ROUTES, ...pack.routes };
  const routesOf = (key: PageKey): RouteObject => {
    const path = pages[key].path.replace(/^\//, "");
    return {
      element: <RequirePage page={key} />,
      children: shellRoutes[key] ?? [{ path: `${path}/*`, element: <Placeholder page={pages[key]} /> }],
    };
  };
  const work = Object.entries(pack.workRoutes).map(
    ([key, children]): RouteObject => ({ element: <RequirePage page={key} work />, children }),
  );
  return [
    {
      path: "/",
      element: <Root />,
      children: [
        { path: "login", element: <Login /> },
        // Signed in or not: a token from the owner sets a new password.
        { path: "reset", element: <ResetPage /> },
        {
          element: <RequireAuth />,
          children: [
            // Work modes (the cashier) are full screen: their own slim bar, no
            // sidebar (kit guidelines, "Work modes"), so they sit beside the Shell.
            ...work,
            {
              element: <Shell />,
              children: [
                ...Object.keys(pages)
                  .filter((k) => !(k in pack.workRoutes))
                  .map(routesOf),
                // The old frontend's moved addresses (app/legacy).
                ...legacyRoutes,
                { path: "*", element: <NotFound /> },
              ],
            },
          ],
        },
      ],
    },
  ];
}

export function buildRouter(pack: Pack) {
  return createBrowserRouter(buildRoutes(pack));
}
