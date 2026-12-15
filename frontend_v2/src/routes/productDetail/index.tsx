import type { RouteObject } from "react-router";

import ProductDetailPage from "./ProductDetailPage";

// The product detail page. The products list, /products/new and
// /products/:id/edit belong to the products screen (routes/products).
export const routes: RouteObject[] = [{ path: "products/:id", element: <ProductDetailPage /> }];
