import { chakra } from "@chakra-ui/react";
import { type Column, formatMoney, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import { num } from "../transfers/format";
import type { WarehouseRow } from "./model";
import { RowEnd, RowMenu, type WarehouseActions } from "./parts/RowMenu";
import { AttentionCell, lineOf, WarehouseName } from "./parts/WarehouseName";

export type WhColumn = "name" | "kinds" | "value" | "attention" | "actions";

interface Opts {
  t: TFunction;
  lang: Lang;
  actions: WarehouseActions;
  phone: boolean;
}

export const moneyText = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

// columnsOf gives the list's columns (the kit example's columns): the
// warehouse with its code and address leads, then jenis obat, nilai stok and
// what needs attention (ListWarehouseStats); the row ends with the fast button
// Pindahkan stok and the "...". The server pages the list, so nothing sorts.
// Phone cards: the name, its line, count and value, the attention badge and
// the "..." (Pindahkan stok inside it).
export function columnsOf({ t, lang, actions, phone }: Opts): Column<WarehouseRow, WhColumn>[] {
  const k = "v2.warehouses.";
  const kinds = (r: WarehouseRow) => (r.stats ? num(r.stats.productCount, lang) : "—");
  const value = (r: WarehouseRow) => (r.stats ? moneyText(r.stats.stockValue, lang) : "—");
  const name: Column<WarehouseRow, WhColumn> = {
    key: "name",
    header: t(`${k}col.name`),
    sortable: false,
    cell: (r) => <WarehouseName w={r.w} lines={[lineOf(r.w)]} />,
    card: "title",
  };
  const attention: Column<WarehouseRow, WhColumn> = {
    key: "attention",
    header: t(`${k}col.attention`),
    sortable: false,
    cell: (r) => <AttentionCell stats={r.stats} />,
  };
  if (phone) {
    return [
      {
        ...name,
        cell: (r) => (
          <WarehouseName
            w={r.w}
            lines={[lineOf(r.w), r.stats ? `${t(`${k}kindsCount`, { n: kinds(r) })} · ${value(r)}` : ""].filter(Boolean)}
          />
        ),
      },
      { ...attention, card: "meta" },
      { key: "actions", header: "", sortable: false, cell: (r) => <RowMenu w={r.w} actions={actions} withMove />, card: "badge" },
    ];
  }
  return [
    name,
    { key: "kinds", header: t(`${k}col.kinds`), sortable: false, numeric: true, cell: kinds },
    {
      key: "value",
      header: t(`${k}col.value`),
      sortable: false,
      numeric: true,
      cell: (r) => <chakra.span fontWeight="semibold">{value(r)}</chakra.span>,
    },
    attention,
    { key: "actions", header: "", sortable: false, width: "12rem", cell: (r) => <RowEnd w={r.w} actions={actions} /> },
  ];
}
