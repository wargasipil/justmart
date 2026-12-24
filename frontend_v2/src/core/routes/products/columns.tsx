import { formatMoney, type Column, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { day, discountText, unixTime } from "../productDetail/format";
import { categoryName } from "./categories";
import { stockIn, stockText, type StockUnitsByBase } from "./model/stockUnit";
import { NameCell } from "./parts/NameCell";
import { ProductThumb } from "./parts/ProductThumb";
import { type RowActions, RowMenu } from "./parts/RowMenu";
import { StockCell } from "./parts/StockCell";
import type { OptionalColumn } from "./prefs";

export type ProdColumn = "name" | OptionalColumn | "actions";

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
  // hidden: the optional columns switched off in "..." > Kolom (desktop).
  hidden: ReadonlySet<OptionalColumn>;
  // stockUnits: the pack each base unit's stock is shown in ("Satuan stok").
  stockUnits: StockUnitsByBase;
  // supplierName: the last supplier's name by id ("" while unknown).
  supplierName(id: string): string;
  // split view: the product open in the side panel ("" = none), and what a
  // click on a name does there (opens the panel instead of the full page).
  openId?: string;
  onOpen?: (p: Product) => void;
}

// columnsOf gives the list's columns (kit example): the picture and name with
// the SKU under it, then the optional columns in the old list's order: the
// category, the base unit, the ready stock (right, with a Low / Out badge),
// on order, the base unit's price, the last opname, and the restock group
// (last price, qty, discount, ordered, arrived, supplier; hidden until picked
// in "..." > Kolom), then the "...". Stock figures follow "Satuan stok". The
// server pages and searches, so no column sorts. On phones a card shows the
// name with the category and "price per unit", the stock badge and the "...".
export function columnsOf(o: ColumnsOptions): Column<Product, ProdColumn>[] {
  const { t, lang, actions, categories, threshold, pharmacy, phone, hidden, stockUnits, supplierName, openId = "", onOpen } = o;
  const price = (p: Product) => formatMoney(Number(p.unitPrice), lang);
  const num = (n: bigint) => n.toLocaleString(lang === "en" ? "en-US" : "id-ID");
  const inUnit = (qty: bigint, p: Product) => {
    const s = stockIn(qty, p.units, p.unit, stockUnits);
    // A base count shows as a bare number (the unit has its own column).
    return s.unit === p.unit && s.rest === 0n ? num(s.qty) : stockText(s, num);
  };
  const restocked = (p: Product) => p.lastRestockArrivedAt > 0n;
  const dash = (s: string) => s || "—";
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
        open={openId !== "" && p.id === openId}
        onOpen={onOpen ? () => onOpen(p) : undefined}
      />
    ),
    sortable: false,
    card: "title",
  });
  const stock: Column<Product, ProdColumn> = {
    key: "stock",
    header: t("v2.products.col.stock"),
    value: (p) => p.readyStock,
    cell: (p) => <StockCell stock={p.readyStock} threshold={threshold} text={inUnit(p.readyStock, p)} />,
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
  const optional: Column<Product, ProdColumn>[] = [
    {
      key: "category",
      header: t("v2.products.col.category"),
      value: (p) => categoryName(categories, p.categoryId),
      cell: (p) => categoryName(categories, p.categoryId) || "—",
      sortable: false,
    },
    { key: "unit", header: t("inventory.products.unit"), value: (p) => p.unit, sortable: false },
    stock,
    {
      key: "onOrder",
      header: t("inventory.products.onOrder"),
      value: (p) => p.onOrderStock,
      cell: (p) => (p.onOrderStock > 0n ? inUnit(p.onOrderStock, p) : "—"),
      numeric: true,
      sortable: false,
    },
    { key: "price", header: t("v2.products.col.price"), value: (p) => p.unitPrice, cell: price, numeric: true, sortable: false },
    {
      key: "lastStocktake",
      header: t("inventory.products.lastStocktake"),
      value: (p) => p.lastStocktakeDate,
      cell: (p) => dash(day(p.lastStocktakeDate)),
      sortable: false,
    },
    {
      key: "lastRestockPrice",
      header: t("inventory.products.lastRestockPrice"),
      value: (p) => p.lastRestockPrice,
      cell: (p) => (restocked(p) ? formatMoney(Number(p.lastRestockPrice), lang) : "—"),
      numeric: true,
      sortable: false,
    },
    {
      key: "lastRestockQty",
      header: t("inventory.products.lastRestockQty"),
      value: (p) => p.lastRestockQty,
      cell: (p) => (restocked(p) ? num(p.lastRestockQty) : "—"),
      numeric: true,
      sortable: false,
    },
    {
      key: "lastRestockDiscount",
      header: t("inventory.products.lastRestockDiscount"),
      value: (p) => p.lastRestockDiscountValue,
      cell: (p) => (restocked(p) ? dash(discountText(p.lastRestockDiscountType, p.lastRestockDiscountValue)) : "—"),
      numeric: true,
      sortable: false,
    },
    {
      key: "lastRestockCreated",
      header: t("inventory.products.lastRestockCreated"),
      value: (p) => p.lastRestockCreatedAt,
      cell: (p) => dash(unixTime(p.lastRestockCreatedAt)),
      sortable: false,
    },
    {
      key: "lastRestockArrived",
      header: t("inventory.products.lastRestockArrived"),
      value: (p) => p.lastRestockArrivedAt,
      cell: (p) => dash(unixTime(p.lastRestockArrivedAt)),
      sortable: false,
    },
    {
      key: "lastSupplier",
      header: t("inventory.products.lastSupplier"),
      value: (p) => supplierName(p.lastRestockSupplierId),
      cell: (p) => (p.lastRestockSupplierId ? dash(supplierName(p.lastRestockSupplierId)) : "—"),
      sortable: false,
    },
  ];
  return [name(() => []), ...optional.filter((c) => !hidden.has(c.key as OptionalColumn)), menu];
}
