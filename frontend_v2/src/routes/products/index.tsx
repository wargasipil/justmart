import type { RouteObject } from "react-router";

import { EditProductPage, NewProductPage } from "./form/pages";
import ProductsPage from "./ProductsPage";

// The catalog list and its add / edit page. The product's own page
// (products/:id) is the productDetail folder's.
export const routes: RouteObject[] = [
  { path: "products", element: <ProductsPage /> },
  { path: "products/new", element: <NewProductPage /> },
  { path: "products/:id/edit", element: <EditProductPage /> },
];
