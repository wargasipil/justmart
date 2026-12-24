import { Button, chakra, HStack, IconButton, Stack, useBreakpointValue } from "@chakra-ui/react";
import { type Column, DetailPage, icons, type SortState, StatusBadge } from "@wargasipil/san-ui-kit";
import { SlidersHorizontalIcon } from "lucide-react";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { type Batch, ExpirySource } from "@gen/inventory_iface/v1/batch_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { hasNoExpiry } from "../../../lib/expiry";
import { activeWarehouseId } from "../../../lib/warehouse";
import { AddBatchDialog, type AddBatchTarget } from "../../stock/parts/AddBatchDialog";
import { AdjustDialog, type AdjustTarget } from "../../stock/parts/AdjustDialog";
import { useMyWarehouses } from "../../stock/queries";
import { baseUnitsIn, costForUnit, costUnitsOf, count, day, daysUntil, expiryLevel, money } from "../format";
import { useBatches, useSupplierRefs } from "../queries";
import { ExpiryDialog } from "./ExpiryDialog";
import { ServerTable } from "./ServerTable";
import { stockText } from "../../supplierReturns/model";
import { HeldChip, PickBar, type PickRow, useLongPress, usePicking } from "../../supplierReturns/parts/Picking";

// The Batches tab (old ProductBatchesTab): the in-stock lots in the active
// warehouse, sorted on the SERVER (ListBatches sort_by) so the order spans
// every page; default soonest expiry first. One cost column per unit (the
// faktur prices the pack, the shelf sells the piece). The expiry pencil is a
// write (SetBatchExpiry): managers only.

// server sort keys; every cost column sorts by the one per-base cost.
const SORT_KEY: Record<string, string> = { batch: "batch_number", supplier: "supplier", expiry: "expiry", qty: "qty" };
const serverKey = (key: string) => (key.startsWith("cost") ? "cost" : (SORT_KEY[key] ?? ""));

// BatchesPanel is the tab with, for a manager, Tambah batch and Koreksi stok
// (the product's lots in the active warehouse, empty ones too) in its title
// row, and Koreksi on each lot.
export function BatchesPanel({ product: p, canManage }: { product: Product; canManage: boolean }) {
  const { t } = useTranslation();
  const whs = useMyWarehouses(canManage).data;
  const activeId = activeWarehouseId();
  const wh = whs?.find((w) => w.id === activeId) ?? whs?.find((w) => w.isDefault) ?? whs?.[0];
  const here = { warehouseId: activeId || wh?.id || "", warehouseName: wh?.name ?? "" };
  const unit = p.units.find((u) => u.isBase)?.name || p.unit;
  const [adding, setAdding] = useState<AddBatchTarget | null>(null);
  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null);
  const adjust = (b?: Batch) => setAdjusting({ ...here, productId: p.id, productName: p.name, unit, batch: b });
  const actions = canManage ? (
    <HStack gap="2">
      <Button size="sm" variant="outline" onClick={() => adjust()} data-testid="product-adjust">
        <SlidersHorizontalIcon />
        {t("v2.stock.adj.action")}
      </Button>
      <Button size="sm" variant="outline" onClick={() => setAdding({ ...here, product: p })} data-testid="product-add-batch">
        <icons.add />
        {t("v2.stock.add.action")}
      </Button>
    </HStack>
  ) : undefined;
  return (
    <DetailPage.Panel value="batches" actions={actions}>
      <BatchesList product={p} canManage={canManage} onAdjust={adjust} />
      {canManage && (
        <>
          <AddBatchDialog target={adding} onClose={() => setAdding(null)} />
          <AdjustDialog target={adjusting} onClose={() => setAdjusting(null)} />
        </>
      )}
    </DetailPage.Panel>
  );
}

export function BatchesList({ product: p, canManage, onAdjust }: { product: Product; canManage: boolean; onAdjust?(b: Batch): void }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState | null>(null);
  const [editing, setEditing] = useState<Batch | null>(null);
  const query = useBatches(p.id, page, sort ? { key: serverKey(sort.key), desc: sort.desc } : null);
  const suppliers = useSupplierRefs((query.data?.rows ?? []).map((b) => b.supplierId));
  // Retur ke pemasok (card RT2): managers pick this product's lots (a long
  // press starts it on a phone) and send them to the return form.
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const pick = usePicking(activeWarehouseId());
  const rowOf = (b: Batch): PickRow => ({
    b,
    product: p.name,
    sku: p.sku,
    supplier: suppliers.get(b.supplierId)?.name ?? "",
  });
  const longPress = useLongPress((id) => {
    const b = query.data?.rows.find((x) => x.id === id);
    if (!b) return;
    pick.setPicking(true);
    if (!pick.picked.has(id)) pick.toggle(rowOf(b));
  });
  const bar = (place: "table" | "cards") => (
    <PickBar place={place} rows={pick.rows} onClear={pick.clear} onReturn={() => pick.startReturn(pick.rows)} />
  );

  const perUnit = costUnitsOf(p.units);
  const costCols =
    perUnit.length < 2 || !perUnit.some((u) => u.isBase)
      ? [{ key: "cost", label: t("inventory.batches.cost"), factor: 1n }]
      : perUnit.map((u) => ({ key: `cost:${u.id}`, label: t("inventory.batches.costInUnit", { unit: u.name }), factor: baseUnitsIn(u) }));

  const columns: Column<Batch>[] = [
    {
      key: "batch",
      header: t("inventory.batches.batchNumber"),
      value: (b) => b.batchNumber,
      cell: (b) => (
        <Stack as="span" gap="0" align="flex-start" data-pick-key={b.id}>
          <span>{b.batchNumber || "—"}</span>
          <HeldChip b={b} text={stockText(Number(b.heldQty), p.units, count)} />
        </Stack>
      ),
      card: "title",
    },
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
    ...costCols.map((c): Column<Batch> => ({
      key: c.key,
      header: c.label,
      value: (b) => b.costPrice,
      cell: (b) => money(costForUnit(b.costPrice, b.costPackPrice, b.costPackFactor, c.factor)),
      numeric: true,
    })),
    {
      key: "qty",
      header: t("inventory.batches.qty"),
      value: (b) => b.currentQuantity,
      cell: (b) => count(b.currentQuantity - b.heldQty),
      numeric: true,
    },
    ...costCols.map((c): Column<Batch> => ({
      key: c.key,
      header: c.label,
      value: (b) => b.costPrice,
      cell: (b) => money(costForUnit(b.costPrice, b.costPackPrice, b.costPackFactor, c.factor)),
      numeric: true,
    })),
    { key: "qty", header: t("inventory.batches.qty"), value: (b) => b.currentQuantity, cell: (b) => count(b.currentQuantity), numeric: true },
  ];
  if (canManage && onAdjust) {
    columns.push({
      key: "adjust",
      header: "",
      sortable: false,
      cell: (b) => (
        <Button
          size="xs"
          variant="ghost"
          color="brand.fg"
          aria-label={t("v2.stock.adj.ofBatch", { no: b.batchNumber || "—" })}
          onClick={(e) => {
            e.stopPropagation();
            onAdjust(b);
          }}
        >
          <SlidersHorizontalIcon />
          {t("v2.stock.adj.short")}
        </Button>
      ),
    });
  }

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
        pick={
          canManage
            ? {
                selectable: !phone || pick.picking,
                selection: pick.keys,
                onSelectionChange: (rows, sel) => pick.onTable(rows.map(rowOf), sel),
                onRowClick: phone
                  ? (b) => {
                      if (longPress.consume()) return;
                      if (pick.picking) pick.toggle(rowOf(b));
                    }
                  : undefined,
                top: bar("table"),
                bottom: bar("cards"),
                rootProps: phone ? longPress.handlers : undefined,
              }
            : undefined
        }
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
  const none = hasNoExpiry(b);
  const days = none ? 0 : daysUntil(b.expiryDate);
  const level = none ? null : expiryLevel(days);
  return (
    <chakra.span display="inline-flex" gap="2" alignItems="center" flexWrap="wrap">
      {none ? t("inventory.batches.noExpiry") : day(b.expiryDate)}
      {level && <StatusBadge status={level === "urgent" ? "failed" : "warning"} size="sm" label={expiryBadge(t, days)} />}
      {b.expirySource === ExpirySource.DEFAULT && (
        <StatusBadge
          status="skipped"
          variant="outline"
          size="sm"
          label={t("inventory.batches.defaultTag")}
          title={t("inventory.batches.defaultTagHint")}
        />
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
