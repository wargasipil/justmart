import type { RouteObject } from "react-router";

import CategoriesList from "./CategoriesList";
import CategoryDetail from "./CategoryDetail";

// Kategori: the tree list and one category's page (manager pages; the
// router's role gate covers both).
export const routes: RouteObject[] = [
  { path: "inventory/categories", element: <CategoriesList /> },
  { path: "inventory/categories/:id", element: <CategoryDetail /> },
];
