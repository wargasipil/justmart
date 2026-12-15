import { chakra, HStack, Stack } from "@chakra-ui/react";
import { StatusBadge } from "@wargasipil/san-ui-kit";

import { money, number, percent, shortMoney, type Words } from "./model/format";
import { type ProductKey, type ProductRow, productValue } from "./model/rows";
import type { AnaColumn } from "./model/view";

const badge = { low: "warning", expiring: "failed", empty: "failed" } as const;

// productColumns gives the Produk table (design D9): the product, the units
// sold (base unit), their value (bold), the profit and margin, and the stock
// at the period's end with a badge when it needs action (amber "Menipis", red
// "Kedaluwarsa < 30 hr" / "Habis"). A phone card shows the product with the
// units sold under it, and the value with the profit and margin at the end.
// (Kit Analytics example; its "last ordered" column has no metric here.)
export function productColumns(w: Words & { phone: boolean }): AnaColumn<ProductRow, ProductKey>[] {
  const { t, lang, phone } = w;
  const v = (key: ProductKey) => (r: ProductRow) => productValue(r, key);
  const profitLine = (r: ProductRow) => t("ana.card.profit", { money: shortMoney(w, r.profit), margin: percent(r.margin) });
  return [
    {
      key: "name",
      header: t("ana.col.medicine"),
      value: v("name"),
      cell: (r) =>
        phone ? (
          <Stack as="span" gap="0">
            <chakra.span>{r.name}</chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontWeight="normal">
              {t("ana.card.sold", { qty: number(r.qty, lang) })}
            </chakra.span>
          </Stack>
        ) : (
          r.name
        ),
      csv: (r) => r.name,
      card: "title",
    },
    { key: "qty", header: t("ana.col.qty"), value: v("qty"), numeric: true, cell: (r) => number(r.qty, lang), csv: (r) => r.qty, card: "hidden" },
    {
      key: "value",
      header: t("ana.col.value"),
      value: v("value"),
      numeric: true,
      cell: (r) =>
        phone ? (
          <Stack as="span" gap="0" align="flex-end">
            <chakra.span>{shortMoney(w, r.value)}</chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontWeight="normal" whiteSpace="nowrap">
              {profitLine(r)}
            </chakra.span>
          </Stack>
        ) : (
          <chakra.span fontWeight="semibold">{money(r.value, lang)}</chakra.span>
        ),
      csv: (r) => r.value,
      card: "value",
    },
    { key: "profit", header: t("ana.col.profit"), value: v("profit"), numeric: true, cell: (r) => money(r.profit, lang), csv: (r) => r.profit, card: "hidden" },
    { key: "margin", header: t("ana.col.margin"), value: v("margin"), numeric: true, cell: (r) => percent(r.margin), csv: (r) => percent(r.margin), card: "hidden" },
    {
      key: "stock",
      header: t("ana.col.stock"),
      value: v("stock"),
      numeric: true,
      descFirst: false,
      cell: (r) => (
        <HStack as="span" gap="2" justify="flex-end">
          <chakra.span>{number(r.stock, lang)}</chakra.span>
          {r.state !== "ok" && <StatusBadge size="sm" status={badge[r.state]} label={t(`ana.state.${r.state}`)} />}
        </HStack>
      ),
      csv: (r) => r.stock,
      card: "hidden",
    },
  ];
}
