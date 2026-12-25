import { Button, chakra, HStack, IconButton, Menu, Portal, Stack } from "@chakra-ui/react";
import { type Column, icons, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { CalendarClockIcon, ExternalLinkIcon, SlidersHorizontalIcon, Trash2Icon, Undo2Icon } from "lucide-react";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";

import { stockText } from "../../supplierReturns/model";
import { HeldChip } from "../../supplierReturns/parts/Picking";
import { isoText, money, num } from "../format";
import { ExpiryBadge, levelOf } from "./ExpiryBadge";

export interface BatchRow {
  b: Batch;
  product: string;
  sku: string;
  supplier: string;
  manufacturer: string;
}

export interface BatchActions {
  dispose(r: BatchRow): void;
  adjust(r: BatchRow): void;
  // Ubah kedaluwarsa (the product page's expiry dialog); managers only.
  editExpiry?(r: BatchRow): void;
  open(r: BatchRow): void;
  // Retur ke pemasok (card RT2): the form with this one lot.
  returnTo?(r: BatchRow): void;
}

export type BatColumn = "product" | "batch" | "expiry" | "qty" | "cost" | "supplier" | "manufacturer" | "received" | "dispose" | "actions";

// DisposeButton is the fast button of an expired lot (red "Musnahkan"); on
// phones it fills the card's last row. A click does not open the row.
export function DisposeButton({ r, actions, full = false, t }: { r: BatchRow; actions: BatchActions; full?: boolean; t: TFunction }) {
  if (levelOf(r.b) !== "expired") return null;
  return (
    <Button
      size={full ? "sm" : "xs"}
      variant="outline"
      colorPalette="red"
      w={full ? "full" : undefined}
      aria-label={t("v2.stock.bat.disposeOf", { no: r.b.batchNumber })}
      onClick={(e) => {
        e.stopPropagation();
        actions.dispose(r);
      }}
      data-testid={`dispose-${r.b.batchNumber}`}
    >
      <Trash2Icon />
      {t("v2.stock.bat.dispose")}
    </Button>
  );
}

// RowMenu ends a row: Musnahkan on expired lots, then "..." with Buka
// produk, Koreksi stok, Ubah kedaluwarsa and Musnahkan (any lot).
function RowMenu({ r, actions, t, canWrite }: { r: BatchRow; actions: BatchActions; t: TFunction; canWrite: boolean }) {
  return (
    <HStack gap="1" justify="flex-end">
      {canWrite && <DisposeButton r={r} actions={actions} t={t} />}
      <Menu.Root positioning={{ placement: "bottom-end" }}>
        <Menu.Trigger asChild>
          <IconButton
            variant="ghost"
            size="sm"
            color="brand.fg"
            aria-label={t("v2.stock.bat.rowMenu", { no: r.b.batchNumber })}
            onClick={(e) => e.stopPropagation()}
          >
            <icons.more />
          </IconButton>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="48" onClick={(e) => e.stopPropagation()}>
              <Menu.Item value="open" onSelect={() => actions.open(r)}>
                <ExternalLinkIcon />
                {t("v2.stock.bat.openProduct")}
              </Menu.Item>
              {canWrite && (
                <Menu.Item value="adjust" onSelect={() => actions.adjust(r)}>
                  <SlidersHorizontalIcon />
                  {t("v2.stock.adj.action")}
                </Menu.Item>
              )}
              {canWrite && actions.editExpiry && (
                <Menu.Item value="expiry" onSelect={() => actions.editExpiry?.(r)}>
                  <CalendarClockIcon />
                  {t("inventory.batches.expiryDialog.title")}
                </Menu.Item>
              )}
              {canWrite && actions.returnTo && (
                <Menu.Item value="return" onSelect={() => actions.returnTo?.(r)}>
                  <Undo2Icon />
                  {t("v2.supplierReturns.pick.return")}
                </Menu.Item>
              )}
              {canWrite && (
                <Menu.Item value="dispose" color="fg.error" onSelect={() => actions.dispose(r)}>
                  <Trash2Icon />
                  {t("v2.stock.bat.dispose")}
                </Menu.Item>
              )}
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </HStack>
  );
}

const muted = { textStyle: "xs", color: "ink.muted", fontWeight: "normal" } as const;

// sellable: what may still be sold of a lot (its stock minus what a
// Disiapkan supplier return holds, card RT2).
export const sellable = (b: Batch) => b.currentQuantity - b.heldQty;

function Held({ r, lang }: { r: BatchRow; lang: Lang }) {
  return <HeldChip b={r.b} text={stockText(Number(r.b.heldQty), r.b.units, (n) => num(n, lang))} />;
}

// batchColumns: the Batch table (kit stock example batchColumns), server
// sorted by expiry so no column sorts on the client. A phone card: the
// product with its batch and expiry under it, the badge top right, what is
// left under it and Musnahkan as a full-width button.
export function batchColumns(o: { t: TFunction; lang: Lang; actions: BatchActions; phone: boolean; canWrite: boolean }): Column<BatchRow, BatColumn>[] {
  const { t, lang, actions, phone, canWrite } = o;
  const c = (k: string) => t(`v2.stock.bat.col.${k}`);
  const expiryText = (r: BatchRow) =>
    levelOf(r.b) === "none" ? t("v2.stock.bat.noExpiry") : isoText(r.b.expiryDate, lang);
  if (phone) {
    const cols: Column<BatchRow, BatColumn>[] = [
      {
        key: "product",
        header: c("product"),
        sortable: false,
        cell: (r) => (
          <Stack as="span" gap="0" data-pick-key={r.b.id}>
            <chakra.span>{r.product}</chakra.span>
            <chakra.span {...muted}>
              <chakra.span fontFamily="mono">{r.b.batchNumber || "—"}</chakra.span> · {r.sku}
            </chakra.span>
            <Held r={r} lang={lang} />
          </Stack>
        ),
        card: "title",
      },
      {
        key: "expiry",
        header: c("expiry"),
        sortable: false,
        cell: (r) => <ExpiryBadge b={r.b} />,
        card: "value",
      },
      {
        key: "qty",
        header: c("qty"),
        sortable: false,
        numeric: true,
        cell: (r) => num(sellable(r.b), lang),
        card: "badge",
      },
    ];
    if (canWrite) {
      cols.push({ key: "dispose", header: "", sortable: false, cell: (r) => <DisposeButton r={r} actions={actions} t={t} full />, card: "action" });
    }
    return cols;
  }
  return [
    {
      key: "product",
      header: c("product"),
      sortable: false,
      cell: (r) => (
        <Stack as="span" gap="0">
          <chakra.span color="ink" fontWeight="medium">
            {r.product}
          </chakra.span>
          <chakra.span {...muted} fontFamily="mono">
            {r.sku}
          </chakra.span>
          <Held r={r} lang={lang} />
        </Stack>
      ),
      card: "title",
    },
    { key: "batch", header: c("batch"), sortable: false, cell: (r) => <chakra.span fontFamily="mono">{r.b.batchNumber || "—"}</chakra.span> },
    {
      key: "expiry",
      header: c("expiry"),
      sortable: false,
      cell: (r) => (
        <HStack as="span" gap="2" wrap="wrap">
          <span>{expiryText(r)}</span>
          <ExpiryBadge b={r.b} />
        </HStack>
      ),
    },
    {
      key: "qty",
      header: c("qty"),
      sortable: false,
      numeric: true,
      cell: (r) => num(sellable(r.b), lang),
    },
    {
      key: "cost",
      header: c("cost"),
      sortable: false,
      numeric: true,
      cell: (r) => money(r.b.costPrice, lang),
    },
    {
      key: "supplier",
      header: c("supplier"),
      sortable: false,
      cell: (r) => r.supplier || "—",
    },
    {
      key: "manufacturer",
      header: c("manufacturer"),
      sortable: false,
      cell: (r) => r.manufacturer || "—",
    },
    {
      key: "received",
      header: c("received"),
      sortable: false,
      cell: (r) => isoText(r.b.receivedAt, lang),
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      cell: (r) => <RowMenu r={r} actions={actions} t={t} canWrite={canWrite} />,
      width: "9rem",
    },
  ];
}
