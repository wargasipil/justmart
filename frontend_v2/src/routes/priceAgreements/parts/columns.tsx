import { chakra } from "@chakra-ui/react";
import { type Column, type Lang, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { PriceAgreement } from "@gen/inventory_iface/v1/price_agreement_pb";
import type { ProductRef } from "@gen/inventory_iface/v1/product_pb";

import { diffText, overBy, statusOf, toneOf } from "../model";
import { K, money, periodText, statusText } from "../words";
import { type AgrActions, RowMenu } from "./RowMenu";

export type AgrColumn = "product" | "unit" | "price" | "line" | "period" | "status" | "actions";

interface Options {
  t: TFunction;
  lang: Lang;
  today: string;
  products: Map<string, ProductRef> | undefined;
  actions: AgrActions;
  phone: boolean;
}

// OverLine is the small red line under an agreed price when the last
// purchase from this supplier (same unit) cost more: "terakhir beli Rp 81.000
// (+3.000)". Nothing otherwise (kit Price agreements example).
function OverLine({ a, t, lang }: { a: PriceAgreement; t: TFunction; lang: Lang }) {
  const over = overBy(a);
  if (over <= 0n) return null;
  return (
    <chakra.span display="block" textStyle="xs" fontWeight="medium" color="red.fg">
      {t(`${K}lastBought`, { price: money(a.lastPurchasePrice, lang), diff: diffText(over) })}
    </chakra.span>
  );
}

// columnsOf gives the agreements table: product (name + SKU), unit, agreed
// price with the red line, period, status and the "...". On phones a card
// shows the product with the price at the end of the title line, then
// "Box · 1 Jan – 31 Des 2026" with the red line under it, the status badge
// and the "..." (kit columns.tsx).
export function columnsOf({ t, lang, today, products, actions, phone }: Options): Column<PriceAgreement, AgrColumn>[] {
  const nameOf = (a: PriceAgreement) => products?.get(a.productId)?.name ?? "—";
  const line: Column<PriceAgreement, AgrColumn>[] = phone
    ? [
        {
          key: "line",
          header: "",
          sortable: false,
          cell: (a) => (
            <>
              {a.unitName} · {periodText(t, a, lang)}
              <OverLine a={a} t={t} lang={lang} />
            </>
          ),
          card: "meta",
        },
      ]
    : [];
  return [
    {
      key: "product",
      header: t(`${K}col.product`),
      sortable: false,
      cell: (a) => (
        <chakra.span display="block" minW="0">
          <chakra.span display="block" truncate>
            {nameOf(a)}
          </chakra.span>
          {!phone && products?.get(a.productId)?.sku && (
            <chakra.span display="block" textStyle="xs" color="ink.muted" fontFamily="mono">
              {products.get(a.productId)?.sku}
            </chakra.span>
          )}
        </chakra.span>
      ),
      card: "title",
    },
    { key: "unit", header: t("inventory.priceAgreements.unit"), sortable: false, cell: (a) => a.unitName || "—", card: "hidden", width: "7rem" },
    {
      key: "price",
      header: t(`${K}col.price`),
      sortable: false,
      numeric: true,
      cell: (a) =>
        phone ? (
          money(a.price, lang)
        ) : (
          <chakra.span display="block" textAlign="end" fontVariantNumeric="tabular-nums">
            <chakra.span display="block" fontWeight="semibold">
              {money(a.price, lang)}
            </chakra.span>
            <OverLine a={a} t={t} lang={lang} />
          </chakra.span>
        ),
      card: "value",
    },
    ...line,
    { key: "period", header: t("inventory.priceAgreements.valid"), sortable: false, cell: (a) => periodText(t, a, lang), card: phone ? "hidden" : "meta" },
    {
      key: "status",
      header: t(`${K}quick`),
      sortable: false,
      cell: (a) => <StatusBadge status={toneOf(statusOf(a, today))} label={statusText(t, a, today)} size="sm" />,
      card: "badge",
      width: "9rem",
    },
    { key: "actions", header: "", sortable: false, cell: (a) => <RowMenu a={a} name={nameOf(a)} actions={actions} />, card: "badge", width: "3.5rem" },
  ];
}
