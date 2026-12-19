import { Wheat } from "lucide-react";
import type { ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router";

import { ProductKind } from "@gen/inventory_iface/v1/product_pb";
import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../../core/lib/auth";
import { routes as productsRoutes } from "../../core/routes/products";
import ProductsPage from "../../core/routes/products/ProductsPage";
import { PRODUCTS_VIEW, type CatalogView } from "../../core/routes/products/view";
import KasirPage from "./kasir/KasirPage";
import DashboardSwitch from "./reports/DashboardSwitch";
import RestoAnalyticsPage from "./reports/RestoAnalyticsPage";
import IngredientPage from "./recipes/IngredientPage";
import IngredientsPage from "./recipes/IngredientsPage";
import MenuItemPage from "./recipes/MenuItemPage";
import KitchenScreen from "./kitchen/KitchenScreen";
import VoidLogPage from "./kitchen/VoidLogPage";
import MejaPage from "./tables/MejaPage";
import TableOrderPage from "./tables/TableOrderPage";

// The restaurant pack's screens. R1 is the skeleton: Menu and Bahan baku are
// core's catalog list narrowed to one product kind with the pack's words; the
// Pelayan's Meja (R7) and the kitchen screen (R8) say what comes there; the
// Kasir is the pack's own (Kasir resto, card R5: kasir/KasirPage).

// Menu: what the Kasir sells (ITEM), in the catalog's words (the glossary
// makes them "Menu").
export const MENU_VIEW: CatalogView = { ...PRODUCTS_VIEW, kind: ProductKind.ITEM };

// Bahan baku: the ingredients (INGREDIENT), never sold.
export const INGREDIENTS_VIEW: CatalogView = {
  kind: ProductKind.INGREDIENT,
  path: "/ingredients",
  icon: Wheat,
  title: "pack.restaurant.ingredients.title",
  description: "pack.restaurant.ingredients.description",
  add: "pack.restaurant.ingredients.add",
  firstEmpty: "pack.restaurant.ingredients.firstEmpty",
  firstEmptyHint: "pack.restaurant.ingredients.firstEmptyHint",
  firstEmptyReadOnly: "pack.restaurant.ingredients.firstEmptyReadOnly",
  empty: "pack.restaurant.ingredients.empty",
};

// Home: "/" is the dashboard for the staff; a Pelayan lands on Meja and the
// kitchen on its screen (the mockups: the waiter's phone home is the tables).
function Home({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role === Role.WAITER) return <Navigate to="/tables" replace />;
  if (user?.role === Role.KITCHEN) return <Navigate to="/kitchen" replace />;
  return <>{children}</>;
}

export const routes: Record<string, RouteObject[]> = {
  // Dasbor (card R10): the restaurant dashboard for the owner and the admin,
  // core's own-performance one for a Kasir.
  dashboard: [{ index: true, element: <Home><DashboardSwitch /></Home> }],
  // Analitik (card R10): the restaurant's tabs (per menu, category, hour,
  // order type, ojol channel, waiter, shifts, voids). Old /analytics/<page>
  // links open it too.
  analytics: [
    { path: "analytics", element: <RestoAnalyticsPage /> },
    { path: "analytics/:legacy", element: <RestoAnalyticsPage /> },
  ],
  // Core's catalog routes with the list narrowed to menu items; a menu
  // item opens the recipe page (card R2), an ingredient its Bahan baku page.
  products: [
    { path: "products", element: <ProductsPage view={MENU_VIEW} /> },
    ...productsRoutes.filter((r) => r.path !== "products"),
    { path: "products/:id", element: <MenuItemPage /> },
  ],
  ingredients: [
    { path: "ingredients", element: <IngredientsPage /> },
    { path: "ingredients/:id", element: <IngredientPage /> },
  ],
  // "Batal setelah ke dapur" (card R8): the void log, every role.
  voids: [{ path: "voids", element: <VoidLogPage /> }],
};

// The Kasir resto (card R5) replaces core's cashier at /pos; Meja (card R7)
// is a work mode beside it: the floor, and a table's bill taking dishes.
export const workRoutes: Record<string, RouteObject[]> = {
  pos: [{ path: "pos", element: <KasirPage /> }],
  // The kitchen screen (KDS, card R8): dark, full screen, tablet / TV.
  kitchen: [{ path: "kitchen", element: <KitchenScreen /> }],
  tables: [
    { path: "tables", element: <MejaPage /> },
    { path: "tables/:tableId/bill/:saleId", element: <TableOrderPage /> },
  ],
};
