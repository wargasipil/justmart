import { formatMoney, type Column, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { categoryName } from "./categories";
import { NameCell } from "./parts/NameCell";
import { ProductThumb } from "./parts/ProductThumb";
import { type RowActions, RowMenu } from "./parts/RowMenu";
import { StockCell } from "./parts/StockCell";

export type ProdColumn = "name" | "category" | "unit" | "stock" | "price" | "actions";

interface ColumnsOptions {
  t: TFunction;
  lang: Lang;
  actions: RowActions;
  categories: readonly Category[];
  // the low-stock threshold, when the role may read Settings.
  threshold: number | undefined;
  pharmacy: boolean;
  // phone: the cards' layout, one card per product.
  phone: boolean;
}

// columnsOf gives the list's columns (kit example): the picture and name with
// the SKU under it, the category, the base unit, the ready stock (right, with
// a Low / Out badge), the base unit's price, then the "...". The server pages
// and searches, so no column sorts (a sort would only order one page). On
// phones a card shows the name with the category and "price per unit", the
// stock badge and the "...".
export function columnsOf({ t, lang, actions, categories, threshold, pharmacy, phone }: ColumnsOptions): Column<Product, ProdColumn>[] {
  const price = (p: Product) => formatMoney(Number(p.unitPrice), lang);
  const name = (lines: (p: Product) => string[]): Column<Product, ProdColumn> => ({
    key: "name",
    header: t("inventory.products.name"),
    value: (p) => p.name,
    cell: (p) => (
      <NameCell
        picture={<ProductThumb productId={p.id} version={Number(p.imageUpdatedAt)} pharmacy={pharmacy} />}
        name={p.name}
        sku={p.sku}
        to={`/products/${p.id}`}
        lines={lines(p)}
      />
    ),
    sortable: false,
    card: "title",
  });
  const stock: Column<Product, ProdColumn> = {
    key: "stock",
    header: t("v2.products.col.stock"),
    value: (p) => p.readyStock,
    cell: (p) => <StockCell stock={p.readyStock} threshold={threshold} />,
    numeric: true,
    sortable: false,
    card: "badge",
  };
  const menu: Column<Product, ProdColumn> = {
    key: "actions",
    header: "",
    cell: (p) => <RowMenu p={p} actions={actions} />,
    sortable: false,
    width: "3rem",
    card: "badge",
  };
  if (phone) {
    const lines = (p: Product) => [
      categoryName(categories, p.categoryId),
      t("v2.products.list.pricePerUnit", { price: price(p), unit: p.unit }),
    ];
    return [name(lines), stock, menu];
  }
  return [
    name(() => []),
    {
      key: "category",
      header: t("v2.products.col.category"),
      value: (p) => categoryName(categories, p.categoryId),
      cell: (p) => categoryName(categories, p.categoryId) || "—",
      sortable: false,
    },
    { key: "unit", header: t("inventory.products.unit"), value: (p) => p.unit, sortable: false },
    stock,
    { key: "price", header: t("v2.products.col.price"), value: (p) => p.unitPrice, cell: price, numeric: true, sortable: false },
    menu,
  ];
}
