import { EmptyState } from "@wargasipil/san-ui-kit";
import { AppShell } from "@wargasipil/san-ui-kit";
import { ChefHat, Wheat } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, type RouteObject } from "react-router";

import { ProductKind } from "@gen/inventory_iface/v1/product_pb";
import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../../core/lib/auth";
import { routes as dashboardRoutes } from "../../core/routes/dashboard";
import { routes as productsRoutes } from "../../core/routes/products";
import ProductsPage from "../../core/routes/products/ProductsPage";
import { PRODUCTS_VIEW, type CatalogView } from "../../core/routes/products/view";
import KasirPage from "./kasir/KasirPage";
import IngredientPage from "./recipes/IngredientPage";
import IngredientsPage from "./recipes/IngredientsPage";
import MenuItemPage from "./recipes/MenuItemPage";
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

// A role's own screen that a later card builds, until then.
function Upcoming({ icon, which }: { icon: ReactNode; which: "kitchen" }) {
  const { t } = useTranslation();
  return (
    <AppShell.Page width="detail">
      <EmptyState.Root size="lg" mt={{ base: "8", md: "16" }} data-testid={`resto-${which}-upcoming`}>
        <EmptyState.Indicator>{icon}</EmptyState.Indicator>
        <EmptyState.Title>{t(`pack.restaurant.${which}.title`)}</EmptyState.Title>
        <EmptyState.Description>{t(`pack.restaurant.${which}.upcoming`)}</EmptyState.Description>
      </EmptyState.Root>
    </AppShell.Page>
  );
}

// Home: "/" is the dashboard for the staff; a Pelayan lands on Meja and the
// kitchen on its screen (the mockups: the waiter's phone home is the tables).
function Home({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role === Role.WAITER) return <Navigate to="/tables" replace />;
  if (user?.role === Role.KITCHEN) return <Navigate to="/kitchen" replace />;
  return <>{children}</>;
}

export const routes: Record<string, RouteObject[]> = {
  dashboard: dashboardRoutes.map((r) => ({ ...r, element: <Home>{r.element}</Home> }) as RouteObject),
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
  kitchen: [{ path: "kitchen/*", element: <Upcoming which="kitchen" icon={<ChefHat />} /> }],
};

// The Kasir resto (card R5) replaces core's cashier at /pos; Meja (card R7)
// is a work mode beside it: the floor, and a table's bill taking dishes.
export const workRoutes: Record<string, RouteObject[]> = {
  pos: [{ path: "pos", element: <KasirPage /> }],
  tables: [
    { path: "tables", element: <MejaPage /> },
    { path: "tables/:tableId/bill/:saleId", element: <TableOrderPage /> },
  ],
};
