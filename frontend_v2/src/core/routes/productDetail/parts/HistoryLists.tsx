import type { Column } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { MovementType, type StockMovement } from "@gen/inventory_iface/v1/stock_pb";
import type { ProductRestockLog, ProductUnitPrice } from "@gen/inventory_iface/v1/product_pb";
import type { ProductTierPrice } from "@gen/inventory_iface/v1/product_price_tier_pb";

import { kindOf } from "../../stock/model/movements";
import { count, discountText, money, signed, unixTime } from "../format";
import { useManufacturerRefs, useMovements, useRestockLogs, useSupplierRefs, useTierPrices, useUnitPrices } from "../queries";
import { ServerTable } from "./ServerTable";

// The read-only history lists: the stock ledger (active warehouse), the
// selling-price history per unit and per wholesale rung, and the restock log
// (old ProductMovementsTab, ProductPriceHistoryTab, ProductRestockTab). Each
// pages on the server; numbers are right-aligned.

const MOVE_KEY: Record<number, string> = {
  [MovementType.PURCHASE]: "purchase",
  [MovementType.SALE]: "sale",
  [MovementType.ADJUSTMENT]: "adjustment",
  [MovementType.WRITE_OFF]: "writeOff",
};

// Transfers and returns have no label in the old locale set: they take the
// Mutasi stok page's words (one kind model for both lists).
function moveLabel(m: StockMovement, t: (key: string) => string): string {
  const key = MOVE_KEY[m.type];
  return key ? t(`inventory.movements.types.${key}`) : t(`v2.stock.kind.${kindOf(m)}`);
}

export function MovementsList({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const columns: Column<StockMovement>[] = [
    { key: "when", header: t("inventory.movements.when"), value: (m) => m.createdAt, cell: (m) => unixTime(m.createdAt), card: "title" },
    {
      key: "type",
      header: t("inventory.movements.type"),
      value: (m) => moveLabel(m, t),
      card: "badge",
    },
    { key: "qty", header: t("inventory.batches.qty"), value: (m) => m.qty, cell: (m) => signed(m.qty), numeric: true },
    { key: "reason", header: t("inventory.movements.reason"), value: (m) => m.reason },
  ];
  return (
    <ServerTable
      query={useMovements(productId, page)}
      columns={columns}
      rowKey={(m) => m.id}
      label={t("inventory.movements.title")}
      page={page}
      onPageChange={setPage}
      empty={t("common.noResults")}
    />
  );
}

const current = (t: (k: string) => string, to: bigint) => (to > 0n ? unixTime(to) : t("inventory.products.priceCurrent"));

export function UnitPriceList({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const columns: Column<ProductUnitPrice>[] = [
    { key: "unit", header: t("inventory.products.priceHistoryUnitCol"), value: (p) => p.unitName, card: "title" },
    { key: "from", header: t("inventory.products.priceFrom"), value: (p) => p.effectiveFrom, cell: (p) => unixTime(p.effectiveFrom) },
    { key: "to", header: t("inventory.products.priceTo"), value: (p) => p.effectiveTo, cell: (p) => current(t, p.effectiveTo) },
    { key: "price", header: t("inventory.products.pricePrice"), value: (p) => p.unitSellPrice, cell: (p) => money(p.unitSellPrice), numeric: true },
  ];
  return (
    <ServerTable
      query={useUnitPrices(productId, page)}
      columns={columns}
      rowKey={(p) => p.id}
      label={t("v2.productDetail.tab.sellingPrice")}
      page={page}
      onPageChange={setPage}
      empty={t("inventory.products.priceHistoryEmpty")}
    />
  );
}

export function TierPriceList({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const columns: Column<ProductTierPrice>[] = [
    { key: "unit", header: t("inventory.products.priceHistoryUnitCol"), value: (p) => p.unitName, card: "title" },
    {
      key: "minQty",
      header: t("inventory.products.tierMinQty"),
      value: (p) => p.minQty,
      cell: (p) => t("inventory.products.tierRung", { qty: p.minQty }),
      numeric: true,
    },
    { key: "from", header: t("inventory.products.priceFrom"), value: (p) => p.effectiveFrom, cell: (p) => unixTime(p.effectiveFrom) },
    { key: "to", header: t("inventory.products.priceTo"), value: (p) => p.effectiveTo, cell: (p) => current(t, p.effectiveTo) },
    { key: "price", header: t("inventory.products.pricePrice"), value: (p) => p.price, cell: (p) => money(p.price), numeric: true },
  ];
  return (
    <ServerTable
      query={useTierPrices(productId, page)}
      columns={columns}
      rowKey={(p) => p.id}
      label={t("v2.productDetail.tab.tierPrice")}
      page={page}
      onPageChange={setPage}
      empty={t("inventory.products.priceHistoryTierEmpty")}
    />
  );
}

// Restock log: who sold it (pemasok) and whose goods arrived (pabrik), the net
// cost per base unit, qty, discount and the order / arrival times.
export function RestockList({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const query = useRestockLogs(productId, page);
  const rows = query.data?.rows ?? [];
  const suppliers = useSupplierRefs(rows.map((r) => r.supplierId));
  const makers = useManufacturerRefs(rows.map((r) => r.manufacturerId));
  const columns: Column<ProductRestockLog>[] = [
    {
      key: "arrived",
      header: t("inventory.products.restockArrived"),
      value: (r) => r.restockArrivedAt,
      cell: (r) => unixTime(r.restockArrivedAt) || "—",
      card: "title",
    },
    { key: "supplier", header: t("inventory.products.restockSupplier"), value: (r) => suppliers.get(r.supplierId)?.name ?? "—" },
    {
      key: "maker",
      header: t("inventory.products.manufacturer"),
      value: (r) => {
        const m = makers.get(r.manufacturerId);
        return m ? `${m.code} · ${m.name}` : "—";
      },
    },
    { key: "price", header: t("inventory.products.restockPrice"), value: (r) => r.price, cell: (r) => money(r.price), numeric: true },
    { key: "qty", header: t("inventory.products.restockQty"), value: (r) => r.qty, cell: (r) => count(r.qty), numeric: true },
    {
      key: "discount",
      header: t("inventory.products.restockDiscount"),
      value: (r) => r.discountValue,
      cell: (r) =>
        (discountText(r.discountType, r.discountValue) || "—") +
        (r.discountValue > 0n && r.discountPerItem ? ` ${t("purchasing.perItemSuffix")}` : ""),
      numeric: true,
    },
    {
      key: "created",
      header: t("inventory.products.restockCreated"),
      value: (r) => r.restockCreatedAt,
      cell: (r) => unixTime(r.restockCreatedAt) || "—",
    },
  ];
  return (
    <ServerTable
      query={query}
      columns={columns}
      rowKey={(r) => r.id}
      label={t("v2.productDetail.tab.restockPrice")}
      page={page}
      onPageChange={setPage}
      empty={t("inventory.products.restockHistoryEmpty")}
    />
  );
}
