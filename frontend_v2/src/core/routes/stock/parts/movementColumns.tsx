import { chakra, HStack, Stack } from "@chakra-ui/react";
import type { Column, Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { StockMovement } from "@gen/inventory_iface/v1/stock_pb";

import { clock, dayMonth, num } from "../format";
import { kindOf, qtyColor, signedText } from "../model/movements";

export type MovColumn = "time" | "product" | "kind" | "user" | "qty" | "after";

const muted = { textStyle: "xs", color: "ink.muted", fontWeight: "normal" } as const;

// KindCell is a movement's type ("Jual", "Pindah masuk", "Opname") with its
// note (an invoice no., a stocktake's name, a reason) muted beside it.
export function KindCell({ m, t }: { m: StockMovement; t: TFunction }) {
  const kind = kindOf(m);
  const note = kind === "count" ? m.reason.replace(/^stocktake:\s*/i, "") : m.reason;
  return (
    <HStack as="span" display="inline-flex" verticalAlign="baseline" gap="1.5" wrap="wrap">
      <span>{t(`v2.stock.kind.${kind}`)}</span>
      {note && (
        <chakra.span {...muted} truncate maxW="16rem">
          {note}
        </chakra.span>
      )}
    </HStack>
  );
}

// movementColumns: the Mutasi stok table (kit stock example): when, the
// product with its lot, the type with its note, who, the change (green in,
// red out) and the lot's stock after it in this warehouse. A phone card: the
// product and lot with the change at the end, the time and type under it,
// what is left at the end; the cards come under a heading per day.
export function movementColumns(o: { t: TFunction; lang: Lang; phone: boolean }): Column<StockMovement, MovColumn>[] {
  const { t, lang, phone } = o;
  const c = (k: string) => t(`v2.stock.mov.col.${k}`);
  const lot = (m: StockMovement) => `${m.productName} · ${m.batchNumber || "—"}`;
  const n = (v: number) => num(v, lang);
  return [
    {
      key: "time",
      header: c("time"),
      sortable: false,
      cell: (m) => (
        <chakra.span fontFamily="mono" textStyle="xs" whiteSpace="nowrap">
          {dayMonth(m.createdAt, lang)} {clock(m.createdAt)}
        </chakra.span>
      ),
      card: "hidden",
      width: "8rem",
    },
    {
      key: "product",
      header: c("product"),
      sortable: false,
      cell: (m) =>
        phone ? (
          <Stack as="span" gap="0">
            <chakra.span>{lot(m)}</chakra.span>
            <chakra.span {...muted}>
              {clock(m.createdAt)} · <KindCell m={m} t={t} />
            </chakra.span>
          </Stack>
        ) : (
          <Stack as="span" gap="0">
            <chakra.span color="ink" fontWeight="medium">
              {m.productName}
            </chakra.span>
            <chakra.span {...muted} fontFamily="mono">
              {m.batchNumber || "—"} · {m.productSku}
            </chakra.span>
          </Stack>
        ),
      card: "title",
    },
    { key: "kind", header: c("kind"), sortable: false, cell: (m) => <KindCell m={m} t={t} />, card: "hidden" },
    { key: "user", header: c("user"), sortable: false, cell: (m) => m.userName || "—", card: "hidden" },
    {
      key: "qty",
      header: c("qty"),
      sortable: false,
      numeric: true,
      cell: (m) => (
        <chakra.span color={qtyColor(m.qty)} fontWeight="semibold" whiteSpace="nowrap">
          {signedText(m.qty, n)}
          {m.baseUnit && ` ${m.baseUnit}`}
        </chakra.span>
      ),
      card: "value",
    },
    {
      key: "after",
      header: c("after"),
      sortable: false,
      numeric: true,
      cell: (m) => (phone ? t("v2.stock.mov.left", { n: n(Number(m.balanceAfter)) }) : n(Number(m.balanceAfter))),
      card: "badge",
    },
  ];
}
