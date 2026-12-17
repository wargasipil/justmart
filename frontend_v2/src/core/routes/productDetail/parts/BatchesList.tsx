import { chakra, IconButton } from "@chakra-ui/react";
import { type Column, icons, type SortState, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { type Batch, ExpirySource } from "@gen/inventory_iface/v1/batch_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { baseUnitsIn, costForUnit, costUnitsOf, count, day, daysUntil, expiryLevel, money } from "../format";
import { useBatches, useSupplierRefs } from "../queries";
import { ExpiryDialog } from "./ExpiryDialog";
import { ServerTable } from "./ServerTable";

// The Batches tab (old ProductBatchesTab): the in-stock lots in the active
// warehouse, sorted on the SERVER (ListBatches sort_by) so the order spans
// every page; default soonest expiry first. One cost column per unit (the
// faktur prices the pack, the shelf sells the piece). The expiry pencil is a
// write (SetBatchExpiry): managers only.

// server sort keys; every cost column sorts by the one per-base cost.
const SORT_KEY: Record<string, string> = { batch: "batch_number", supplier: "supplier", expiry: "expiry", qty: "qty" };
const serverKey = (key: string) => (key.startsWith("cost") ? "cost" : (SORT_KEY[key] ?? ""));

export function BatchesList({ product: p, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState | null>(null);
  const [editing, setEditing] = useState<Batch | null>(null);
  const query = useBatches(p.id, page, sort ? { key: serverKey(sort.key), desc: sort.desc } : null);
  const suppliers = useSupplierRefs((query.data?.rows ?? []).map((b) => b.supplierId));

  const perUnit = costUnitsOf(p.units);
  const costCols =
    perUnit.length < 2 || !perUnit.some((u) => u.isBase)
      ? [{ key: "cost", label: t("inventory.batches.cost"), factor: 1n }]
      : perUnit.map((u) => ({ key: `cost:${u.id}`, label: t("inventory.batches.costInUnit", { unit: u.name }), factor: baseUnitsIn(u) }));

  const columns: Column<Batch>[] = [
    { key: "batch", header: t("inventory.batches.batchNumber"), value: (b) => b.batchNumber, cell: (b) => b.batchNumber || "—", card: "title" },
    {
      key: "supplier",
      header: t("inventory.batches.supplier"),
      value: (b) => suppliers.get(b.supplierId)?.name ?? "",
      cell: (b) => {
        const s = suppliers.get(b.supplierId);
        return s ? `${s.code} · ${s.name}` : "—";
      },
    },
    {
      key: "expiry",
      header: t("inventory.batches.expiry"),
      value: (b) => b.expiryDate,
      cell: (b) => <ExpiryCell batch={b} onEdit={canManage ? () => setEditing(b) : undefined} />,
    },
    ...costCols.map(
      (c): Column<Batch> => ({
        key: c.key,
        header: c.label,
        value: (b) => b.costPrice,
        cell: (b) => money(costForUnit(b.costPrice, b.costPackPrice, b.costPackFactor, c.factor)),
        numeric: true,
      }),
    ),
    { key: "qty", header: t("inventory.batches.qty"), value: (b) => b.currentQuantity, cell: (b) => count(b.currentQuantity), numeric: true },
  ];

  return (
    <>
      <ServerTable
        query={query}
        columns={columns}
        rowKey={(b) => b.id}
        label={t("inventory.batches.title")}
        page={page}
        onPageChange={setPage}
        empty={t("common.noResults")}
        sort={sort}
        onSortChange={(s) => {
          setSort(s);
          setPage(1);
        }}
      />
      {canManage && <ExpiryDialog batch={editing} productName={p.name} onClose={() => setEditing(null)} />}
    </>
  );
}

// ExpiryCell: "does not expire" for such a lot, else the date with a badge
// when it is near (red under a month, amber under three) and a "default" tag
// when the date is still the product's estimate, not read off the pack.
function ExpiryCell({ batch: b, onEdit }: { batch: Batch; onEdit?: () => void }) {
  const { t } = useTranslation();
  const none = b.expirySource === ExpirySource.NONE;
  const days = none ? 0 : daysUntil(b.expiryDate);
  const level = none ? null : expiryLevel(days);
  return (
    <chakra.span display="inline-flex" gap="2" alignItems="center" flexWrap="wrap">
      {none ? t("inventory.batches.noExpiry") : day(b.expiryDate)}
      {level && <StatusBadge status={level === "urgent" ? "failed" : "warning"} size="sm" label={expiryBadge(t, days)} />}
      {b.expirySource === ExpirySource.DEFAULT && (
        <StatusBadge status="skipped" variant="outline" size="sm" label={t("inventory.batches.defaultTag")} title={t("inventory.batches.defaultTagHint")} />
      )}
      {onEdit && (
        <IconButton
          size="2xs"
          variant="ghost"
          aria-label={t("inventory.batches.editExpiry")}
          onClick={(e) => {
            e.stopPropagation();
            onEdit();
          }}
        >
          <icons.edit />
        </IconButton>
      )}
    </chakra.span>
  );
}

// Same wording as the old ExpiryBadge (locales expiryBadge.*).
function expiryBadge(t: TFunction, days: number): string {
  if (days <= 0) return t("expiryBadge.expired");
  if (days === 1) return t("expiryBadge.tomorrow");
  if (days < 30) return t("expiryBadge.inDays", { count: days });
  if (days < 90) return t("expiryBadge.inWeeks", { count: Math.round(days / 7) });
  return t("expiryBadge.inMonths", { count: Math.round(days / 30) });
}
