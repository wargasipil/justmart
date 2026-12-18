import { chakra, Stack } from "@chakra-ui/react";

import { type Bucket, bucketName, type DailyKey, dailyValue, type Grain } from "./model/figures";
import type { Basis } from "./model/filters";
import { money, number, percent, shortMoney, type Words } from "./model/format";
import type { AnaColumn } from "./model/view";

const margin = (b: Bucket) => dailyValue(b, "margin");
const startValue = (b: Bucket) => dailyValue(b, "date");

// dailyColumns gives the Harian table (the chart's numbers in rows): the day,
// week or month, what sold, its cost of goods, the profit and margin, the
// transactions, the units and the refunds. A phone card shows the day with
// its profit under it and what sold at the end of the line. (Kit Analytics
// example.) A figure the filters on cannot narrow (basis) reads "—".
export function dailyColumns(w: Words & { grain: Grain; phone: boolean; basis?: Basis }): AnaColumn<Bucket, DailyKey>[] {
  const { t, lang, grain, phone, basis } = w;
  const m = (n: number) => money(n, lang);
  const dash = (ok: boolean | undefined, text: string) => (ok === false ? "—" : text);
  return [
    {
      key: "date",
      header: t(`ana.col.${grain}`),
      value: startValue,
      descFirst: false,
      cell: (b) =>
        phone ? (
          <Stack as="span" gap="0">
            <chakra.span>{bucketName(b, grain, lang)}</chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontWeight="normal">
              {t("ana.card.profit", { money: shortMoney(w, b.profit), margin: percent(margin(b)) })}
            </chakra.span>
          </Stack>
        ) : (
          bucketName(b, grain, lang)
        ),
      csv: (b) => bucketName(b, grain, lang),
      card: "title",
    },
    {
      key: "sales",
      header: t("ana.col.sales"),
      value: (b) => b.sales,
      numeric: true,
      cell: (b) => (phone ? shortMoney(w, b.sales) : <chakra.span fontWeight="semibold">{m(b.sales)}</chakra.span>),
      csv: (b) => b.sales,
      card: "value",
    },
    { key: "cost", header: t("ana.col.cost"), value: (b) => b.cost, numeric: true, cell: (b) => m(b.cost), csv: (b) => b.cost, card: "hidden" },
    { key: "profit", header: t("ana.col.profit"), value: (b) => b.profit, numeric: true, cell: (b) => m(b.profit), csv: (b) => b.profit, card: "hidden" },
    { key: "margin", header: t("ana.col.margin"), value: margin, numeric: true, cell: (b) => percent(margin(b)), csv: (b) => percent(margin(b)), card: "hidden" },
    {
      key: "tx",
      header: t("ana.col.tx"),
      value: (b) => b.tx,
      numeric: true,
      cell: (b) => dash(basis?.tx, number(b.tx, lang)),
      csv: (b) => dash(basis?.tx, String(b.tx)),
      card: "hidden",
    },
    {
      key: "items",
      header: t("ana.col.items"),
      value: (b) => b.items,
      numeric: true,
      cell: (b) => dash(basis?.units, number(b.items, lang)),
      csv: (b) => dash(basis?.units, String(b.items)),
      card: "hidden",
    },
    {
      key: "refunds",
      header: t("ana.col.refunds"),
      value: (b) => b.refunds,
      numeric: true,
      cell: (b) => dash(basis?.refunds, m(b.refunds)),
      csv: (b) => dash(basis?.refunds, String(b.refunds)),
      card: "hidden",
    },
  ];
}

