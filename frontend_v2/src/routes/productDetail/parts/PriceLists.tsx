import { Button, HStack, Text } from "@chakra-ui/react";
import { type Column, DataTable, icons, StatusBadge } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Product, ProductUnit } from "@gen/inventory_iface/v1/product_pb";
import type { ProductPriceTier } from "@gen/inventory_iface/v1/product_price_tier_pb";

import { count, marginText, money } from "../format";
import { useDeleteTier } from "../mutations";
import { useTiers } from "../queries";
import { RowActions } from "./RowActions";
import { ServerTable } from "./ServerTable";
import { TierDialog } from "./TierDialog";

// The Prices tabs: the units with their selling price and margin over the
// last cost (from the product itself) and the wholesale ladder (old UnitsCard,
// ProductGrosirPanel). Every role reads them; add / edit / delete only for
// managers.

export function UnitsTable({ product: p }: { product: Product }) {
  const { t } = useTranslation();
  const units = p.units.filter((u) => u.active);
  const tierCount = (u: ProductUnit) => p.priceTiers.filter((x) => x.productUnitId === u.id).length;
  const columns: Column<ProductUnit>[] = [
    {
      key: "unit",
      header: t("inventory.products.priceHistoryUnitCol"),
      value: (u) => Number(u.factor),
      cell: (u) => (
        <HStack gap="2">
          <Text fontWeight="medium">{u.name}</Text>
          {u.isBase && <StatusBadge status="info" size="sm" label={t("inventory.products.baseUnit")} />}
        </HStack>
      ),
      card: "title",
    },
    { key: "factor", header: t("inventory.products.unitFactor"), value: (u) => u.factor, cell: (u) => `×${count(u.factor)}`, numeric: true },
    { key: "price", header: t("inventory.products.pricePrice"), value: (u) => u.sellPrice, cell: (u) => money(u.sellPrice), numeric: true },
    {
      key: "margin",
      header: t("inventory.products.marginCol"),
      value: (u) => u.sellPrice - p.referenceCost * u.factor,
      cell: (u) => marginText(u.sellPrice, p.referenceCost * u.factor) || "—",
      numeric: true,
    },
    {
      key: "tiers",
      header: t("priceTiers.section"),
      value: tierCount,
      cell: (u) => (tierCount(u) > 0 ? t("priceTiers.unitTierCount", { count: tierCount(u) }) : "—"),
      numeric: true,
    },
  ];
  return (
    <DataTable.Root rows={units} columns={columns} rowKey={(u) => u.id} label={t("v2.productDetail.tab.units")} size="sm">
      <DataTable.Table empty={t("common.noResults")} />
    </DataTable.Root>
  );
}

export function AddButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <Button size="sm" variant="subtle" colorPalette="brand" onClick={onClick}>
      <icons.add />
      {label}
    </Button>
  );
}

export function TiersList({ product: p, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<ProductPriceTier | "new" | null>(null);
  const del = useDeleteTier();
  const query = useTiers(p.id, page);
  const rows = query.data?.rows ?? [];
  const unitOf = (id: string) => p.units.find((u) => u.id === id);
  // A rung no cheaper than the normal price never applies; one no cheaper
  // than the rung below it never wins (POS takes the lowest qualifying price).
  const note = (x: ProductPriceTier) => {
    const unit = unitOf(x.productUnitId);
    if (unit && x.price >= unit.sellPrice) return { status: "failed" as const, label: t("priceTiers.notCheaper") };
    const below = rows.filter((r) => r.productUnitId === x.productUnitId && r.minQty < x.minQty).sort((a, b) => b.minQty - a.minQty)[0];
    if (below && x.price >= below.price) return { status: "warning" as const, label: t("priceTiers.notDescending") };
    return null;
  };
  const columns: Column<ProductPriceTier>[] = [
    { key: "minQty", header: t("priceTiers.minQty"), value: (x) => x.minQty, cell: (x) => t("priceTiers.rule", { count: x.minQty }), card: "title" },
    { key: "price", header: t("priceTiers.price"), value: (x) => x.price, cell: (x) => money(x.price), numeric: true },
    {
      key: "margin",
      header: t("inventory.products.marginCol"),
      value: (x) => x.price,
      cell: (x) => marginText(x.price, p.referenceCost * (unitOf(x.productUnitId)?.factor ?? 1n)) || "—",
      numeric: true,
    },
    {
      key: "saving",
      header: t("priceTiers.saving"),
      value: (x) => x.price,
      cell: (x) => {
        const normal = unitOf(x.productUnitId)?.sellPrice ?? 0n;
        const saving = normal - x.price;
        return saving > 0n ? `${money(saving)} (${((Number(saving) * 100) / Number(normal)).toFixed(0)}%)` : "—";
      },
      numeric: true,
    },
    {
      key: "note",
      header: t("v2.productDetail.col.note"),
      cell: (x) => {
        const n = note(x);
        return n ? <StatusBadge status={n.status} size="sm" label={n.label} /> : null;
      },
      card: "badge",
    },
    ...(canManage
      ? [
          {
            key: "actions",
            header: t("common.actions"),
            cell: (x: ProductPriceTier) => (
              <RowActions
                editLabel={t("priceTiers.editTitle")}
                deleteLabel={t("priceTiers.deleteTitle")}
                onEdit={() => setEditing(x)}
                confirmTitle={t("priceTiers.deleteTitle")}
                confirmBody={t("priceTiers.deleteBody")}
                onDelete={() => del.mutateAsync(x.id)}
                deletedText={t("v2.productDetail.tiers.deleted")}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <HStack justify="space-between" gap="4" mb="3">
        <Text textStyle="xs" color="ink.muted">
          {t("priceTiers.overridesDiscount")}
        </Text>
        {canManage && <AddButton label={t("priceTiers.add")} onClick={() => setEditing("new")} />}
      </HStack>
      <ServerTable
        query={query}
        columns={columns}
        rowKey={(x) => x.id}
        label={t("priceTiers.section")}
        page={page}
        onPageChange={setPage}
        empty={t("priceTiers.empty")}
        groups={{
          of: (x) => x.productUnitId,
          order: [...p.units].sort((a, b) => Number(a.factor - b.factor)).map((u) => u.id),
          label: (id) => {
            const u = unitOf(id);
            return u ? t("v2.productDetail.tiers.normalPrice", { unit: u.name, price: money(u.sellPrice) }) : id;
          },
        }}
      />
      {canManage && <TierDialog product={p} editing={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
