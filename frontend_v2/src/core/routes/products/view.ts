import type { LucideIcon } from "lucide-react";
import { Package } from "lucide-react";

import { ProductKind } from "@gen/inventory_iface/v1/product_pb";

// A catalog view: which kind of product a list page shows and the words it
// uses. Core's /products shows every kind with the catalog's own words (the
// glossary makes them Produk / Obat / Menu); a pack page may show one kind
// with its own words (the restaurant's Bahan baku = INGREDIENT), rendering
// core's ProductsPage with its view. Text values are i18n keys.
export interface CatalogView {
  kind: ProductKind;
  // The list's own address: the add page goes back here.
  path: string;
  icon: LucideIcon;
  title: string;
  description: string;
  add: string;
  firstEmpty: string;
  firstEmptyHint: string;
  firstEmptyReadOnly: string;
  empty: string;
}

export const PRODUCTS_VIEW: CatalogView = {
  kind: ProductKind.UNSPECIFIED,
  path: "/products",
  icon: Package,
  title: "inventory.products.title",
  description: "v2.products.list.description",
  add: "inventory.products.addTitle",
  firstEmpty: "v2.products.list.firstEmpty",
  firstEmptyHint: "v2.products.list.firstEmptyHint",
  firstEmptyReadOnly: "v2.products.list.firstEmptyReadOnly",
  empty: "v2.products.list.empty",
};

// The add page's address for a view: an INGREDIENT is created as one.
export function newProductPath(view: CatalogView): string {
  return view.kind === ProductKind.INGREDIENT ? "/products/new?kind=ingredient" : "/products/new";
}

// kindFromSearch reads the add page's ?kind= (anything else is an ITEM).
export function kindFromSearch(search: URLSearchParams): ProductKind {
  return search.get("kind") === "ingredient" ? ProductKind.INGREDIENT : ProductKind.ITEM;
}

// The state the list hands the add page: where to go back to (and that list's
// name, for the back link), and its title.
export interface AddState {
  back: string;
  backLabel: string;
  title: string;
}

// The state the products list's split view hands the edit page: the list's
// address (search, page and the open panel), so Save and Cancel come back to
// it instead of the product's own page.
export interface EditState {
  back: string;
}
