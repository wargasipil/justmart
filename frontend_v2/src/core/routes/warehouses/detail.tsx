import { type DetailActions, type DetailTabTree, icons } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, BoxesIcon, ClipboardCheckIcon, HistoryIcon, LayoutGridIcon, PillIcon, StarIcon } from "lucide-react";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import type { Stats } from "./model";

// The detail page's rail tabs and header actions (the kit example's
// detail.tsx; kit guidelines "Detail pages", rules 1-3).

const k = "v2.warehouses.";

// tabsOf: Ringkasan, then the Stok group (stock per product with its count;
// Batch amber with the lots needing action, the same count as the Batch
// panel's "Perlu tindakan" chip it opens on; Mutasi; Opname), then Pindah
// (the transfers from or to here, with their count).
export function tabsOf(t: TFunction, s: Stats | undefined, moves: number | undefined, attention: number | undefined): DetailTabTree {
  return [
    { value: "summary", label: t(`${k}tab.summary`), icon: <LayoutGridIcon /> },
    {
      label: t(`${k}tab.stockGroup`),
      tabs: [
        { value: "stock", label: t(`${k}tab.stock`), icon: <PillIcon />, ...(s ? { count: s.productCount } : {}) },
        { value: "batches", label: t(`${k}tab.batches`), icon: <BoxesIcon />, ...(attention ? { count: attention, needsAction: true } : {}) },
        { value: "movements", label: t(`${k}tab.movements`), icon: <HistoryIcon /> },
        { value: "counts", label: t(`${k}tab.counts`), icon: <ClipboardCheckIcon /> },
      ],
    },
    {
      label: t(`${k}tab.moveGroup`),
      tabs: [{ value: "moves", label: t(`${k}tab.moves`), icon: <ArrowLeftRightIcon />, ...(moves !== undefined ? { count: moves } : {}) }],
    },
  ];
}

export interface HeaderHandlers {
  move(): void;
  count(): void;
  edit(): void;
  makeMain(): void;
  archive(): void;
  unarchive(): void;
}

// headerActions: Pindahkan stok is the solid main action, Mulai opname the
// outline one (on phones: the bottom bar, Opname left, Pindahkan right); Ubah,
// Jadikan gudang utama and Arsipkan (red, asks first) sit in "...". The main
// warehouse has no "make main" nor archive; an archived one edits and has
// Aktifkan lagi as its main action.
export function headerActions(t: TFunction, w: Warehouse, h: HeaderHandlers): DetailActions {
  const edit = { value: "edit", label: t(`${k}row.edit`), icon: <icons.edit />, onSelect: h.edit };
  if (!w.active) return { main: { value: "unarchive", label: t(`${k}row.unarchive`), icon: <ArchiveRestoreIcon />, onSelect: h.unarchive }, more: [edit] };
  return {
    main: { value: "move", label: t(`${k}move`), icon: <ArrowLeftRightIcon />, onSelect: h.move },
    others: [{ value: "count", label: t(`${k}detail.startCount`), icon: <ClipboardCheckIcon />, onSelect: h.count }],
    more: [
      edit,
      ...(w.isDefault
        ? []
        : [
            { value: "main", label: t(`${k}row.makeMain`), icon: <StarIcon />, onSelect: h.makeMain },
            { value: "archive", label: t(`${k}row.archive`), icon: <ArchiveIcon />, destructive: true, onSelect: h.archive },
          ]),
    ],
  };
}
