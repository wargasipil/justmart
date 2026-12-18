import { chakra, Stack } from "@chakra-ui/react";

import { money, number, percent, shortMoney, type Words } from "./model/format";
import type { Basis } from "./model/filters";
import { type UserKey, type UserRow, userValue } from "./model/rows";
import type { AnaColumn } from "./model/view";

// userColumns gives the Pengguna table: the cashier, the transactions, the
// sales (bold), the units, the average transaction and the profit. A phone
// card shows the cashier with the transactions and units under them, and the
// sales with the profit at the end. (Kit Analytics example; its "last sale"
// column has no metric here.) Refunds come last; a figure the filters on
// cannot narrow (basis) reads "—".
export function userColumns(w: Words & { phone: boolean; basis?: Basis }): AnaColumn<UserRow, UserKey>[] {
  const { t, lang, phone, basis } = w;
  const dash = (ok: boolean | undefined, text: string) => (ok === false ? "—" : text);
  const v = (key: UserKey) => (r: UserRow) => userValue(r, key);
  const margin = (r: UserRow) => (r.sales === 0 ? 0 : r.profit / r.sales);
  return [
    {
      key: "name",
      header: t("ana.col.user"),
      value: v("name"),
      cell: (r) =>
        phone ? (
          <Stack as="span" gap="0">
            <chakra.span>{r.name}</chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontWeight="normal">
              {t("ana.card.tx", { n: dash(basis?.tx, number(r.tx, lang)), items: dash(basis?.units, number(r.items, lang)) })}
            </chakra.span>
          </Stack>
        ) : (
          r.name
        ),
      csv: (r) => r.name,
      card: "title",
    },
    {
      key: "tx",
      header: t("ana.col.tx"),
      value: v("tx"),
      numeric: true,
      cell: (r) => dash(basis?.tx, number(r.tx, lang)),
      csv: (r) => dash(basis?.tx, String(r.tx)),
      card: "hidden",
    },
    {
      key: "sales",
      header: t("ana.col.userSales"),
      value: v("sales"),
      numeric: true,
      cell: (r) =>
        phone ? (
          <Stack as="span" gap="0" align="flex-end">
            <chakra.span>{shortMoney(w, r.sales)}</chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontWeight="normal" whiteSpace="nowrap">
              {t("ana.card.profit", { money: shortMoney(w, r.profit), margin: percent(margin(r)) })}
            </chakra.span>
          </Stack>
        ) : (
          <chakra.span fontWeight="semibold">{money(r.sales, lang)}</chakra.span>
        ),
      csv: (r) => r.sales,
      card: "value",
    },
    {
      key: "items",
      header: t("ana.col.items"),
      value: v("items"),
      numeric: true,
      cell: (r) => dash(basis?.units, number(r.items, lang)),
      csv: (r) => dash(basis?.units, String(r.items)),
      card: "hidden",
    },
    {
      key: "avg",
      header: t("ana.col.avg"),
      value: v("avg"),
      numeric: true,
      cell: (r) => dash(basis?.tx, money(r.avg, lang)),
      csv: (r) => dash(basis?.tx, String(r.avg)),
      card: "hidden",
    },
    { key: "profit", header: t("ana.col.profit"), value: v("profit"), numeric: true, cell: (r) => money(r.profit, lang), csv: (r) => r.profit, card: "hidden" },
    {
      key: "refunds",
      header: t("ana.col.refunds"),
      value: v("refunds"),
      numeric: true,
      cell: (r) => dash(basis?.refunds, money(r.refunds, lang)),
      csv: (r) => dash(basis?.refunds, String(r.refunds)),
      card: "hidden",
    },
  ];
}

