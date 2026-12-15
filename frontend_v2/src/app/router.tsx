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
import PosPage from "../routes/pos/PosPage";
import { routes as prescriptionsRoutes } from "../routes/prescriptions";
import { routes as priceAgreementsRoutes } from "../routes/priceAgreements";
import { routes as productDetailRoutes } from "../routes/productDetail";
import { routes as productsRoutes } from "../routes/products";
import { routes as profileRoutes } from "../routes/profile";
import { routes as purchasingRoutes } from "../routes/purchasing";
import { balanceSheetRoutes, cashFlowRoutes, equityRoutes, notesRoutes, profitLossRoutes } from "../routes/reports";
import { routes as settingsRoutes } from "../routes/settings";
import { batchesRoutes, movementsRoutes, stocktakeRoutes } from "../routes/stock";
import { routes as suppliersRoutes } from "../routes/suppliers";
import { routes as taxRoutes } from "../routes/tax";
import { routes as transfersRoutes } from "../routes/transfers";
import { routes as usersRoutes } from "../routes/users";
import { routes as warehousesRoutes } from "../routes/warehouses";
import Login from "../routes/Login";
import { NotBuilt, NotFound } from "../routes/StatusPages";
import { useAuth } from "../lib/auth";
import { useBusinessMode } from "../queries/settings";
import { NotificationsScreen } from "./Bell";
import { DocumentTitle, GlossaryBridge } from "./Bridges";
import { RequireAuth, RequirePage } from "./guards";
import { pageLabel } from "./menu";
import { PAGES, type PageKey } from "./pages";
import { Shell } from "./Shell";

// Root sits above every route: the mode-aware glossary and the tab title.
function Root() {
  return (
    <>
      <GlossaryBridge />
      <DocumentTitle />
      <Outlet />
    </>
  );
}

function Placeholder({ page }: { page: PageKey }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { isPharmacy } = useBusinessMode(!!user);
  return <NotBuilt title={pageLabel(PAGES[page], t, isPharmacy)} />;
}

// Pages built in this card; every other page in PAGES gets a placeholder at
// its path (and below it, e.g. /products/:id) behind its role gate, so the
// menu works for every role from day one. A later card replaces a placeholder
// by adding its routes here.
const BUILT: Partial<Record<PageKey, RouteObject[]>> = {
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
  // F5: selling (Resep; Pesanan and the cashier below).
  prescriptions: prescriptionsRoutes,
  orders: ordersRoutes,
};

function routesOf(key: PageKey): RouteObject {
  const path = PAGES[key].path.replace(/^\//, "");
  return {
    element: <RequirePage page={key} />,
    children: BUILT[key] ?? [{ path: `${path}/*`, element: <Placeholder page={key} /> }],
  };
}

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <Root />,
    children: [
      { path: "login", element: <Login /> },
      {
        element: <RequireAuth />,
        children: [
          // The cashier is a full-screen work mode: its own slim bar, no
          // sidebar (kit guidelines, "Work modes"), so it sits beside the Shell.
          { element: <RequirePage page="pos" />, children: [{ path: "pos", element: <PosPage /> }] },
          {
            element: <Shell />,
            children: [
              ...(Object.keys(PAGES) as PageKey[]).filter((k) => k !== "pos").map(routesOf),
              { path: "*", element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
];

export const router = createBrowserRouter(routes);
