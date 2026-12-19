import { chakra, HStack, Text } from "@chakra-ui/react";
import { type Column, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { BikeIcon, ShoppingBagIcon, StoreIcon, UtensilsIcon } from "lucide-react";
import type { ReactNode } from "react";

import { OrderType, type Sale, SaleStatus, TenderMethod } from "@gen/pos_iface/v1/sale_pb";

import type { PackOrderList } from "../../../core/pack/types";
import { type ColumnsArgs, payText, RowMenu, SaleStatusBadge } from "../../../core/routes/orders/parts/rows";
import { money, saleMoment } from "../../../core/routes/orders/words";
import { queueLabel } from "../kitchen/model";
import { RK } from "./model";

const O = `${RK}orders.`;

// orderNo: the queue number the guest heard ("A-041"), else the sale number.
export const orderNo = (s: Sale) => queueLabel(s.queueNo) || s.saleNo;

// kindText: what the order was (mockup resto_orders_1's Jenis): its table
// (and its bill when the table's bill was split: "Meja 4 · bill B"; the
// first bill "A" is every table's, so it is not repeated), its ojol channel,
// take-away, dine-in.
export function kindText(s: Sale, t: TFunction): string {
  if (s.tableName) {
    const table = t(`${O}table`, { name: s.tableName });
    return s.billLabel && s.billLabel !== "A" ? `${table} · ${t(`${O}bill`, { label: s.billLabel })}` : table;
  }
  if (s.channelName) return s.channelName;
  switch (s.orderType) {
    case OrderType.DINE_IN:
      return t(`${RK}types.DINE_IN`);
    case OrderType.TAKEAWAY:
      return t(`${RK}types.TAKEAWAY`);
    case OrderType.OJOL:
      return t(`${RK}types.OJOL`);
    default:
      return t(`${RK}types.OTHER`);
  }
}

function kindIcon(s: Sale): ReactNode {
  if (s.tableName || s.orderType === OrderType.DINE_IN) return <UtensilsIcon size={14} />;
  if (s.channelName || s.orderType === OrderType.OJOL) return <BikeIcon size={14} />;
  if (s.orderType === OrderType.TAKEAWAY) return <ShoppingBagIcon size={14} />;
  return <StoreIcon size={14} />;
}

// isOpenOrder: a DRAFT sent to the kitchen or on a table (not paid yet).
export const isOpenOrder = (s: Sale) => s.status === SaleStatus.DRAFT && (s.sentAt > 0n || !!s.tableId);

const METHOD: Record<number, string> = { [TenderMethod.CASH]: "cash", [TenderMethod.QRIS]: "qris", [TenderMethod.CARD]: "card" };

// payWords: how it was paid (Bayar): the tenders ("Tunai + QRIS"), the
// channel's wallet ("Dompet GoFood"), core's words otherwise; "—" unpaid.
export function payWords(s: Sale, t: TFunction): string {
  if (isOpenOrder(s) || s.status === SaleStatus.VOIDED) return "—";
  if (s.channelName && !s.isCredit) return t(`${O}wallet`, { name: s.channelName });
  const methods = [...new Set(s.tenders.map((x) => METHOD[x.method]).filter(Boolean))];
  if (methods.length > 0) return methods.map((m) => t(`${O}method.${m}`)).join(" + ");
  return payText(t, s);
}

// columns: Pesanan's table in a restaurant: No., Jenis, Pelayan / Kasir, Jam,
// Total, Bayar, Status, then core's row menu. On a phone, one card per order:
// what it was (Meja 4, GoFood ...) and its total on top, the number, time,
// who and how it was paid, the status.
function columns({ t, lang, actions, gates, cashiers, phone }: ColumnsArgs): Column<Sale, string>[] {
  const person = (s: Sale) => s.waiterName || cashiers?.get(s.cashierUserId) || "…";
  const clock = (s: Sale) => {
    const m = saleMoment(s, lang);
    const today = new Date().toDateString() === new Date(Number(s.completedAt || s.createdAt) * 1000).toDateString();
    return today ? m.time : `${m.dayMonth} ${m.time}`;
  };
  const status: Column<Sale, string> = {
    key: "status",
    header: phone ? "" : t(`${O}col.status`),
    sortable: false,
    value: (s) => (isOpenOrder(s) ? t(`${O}unpaid`) : s.status),
    cell: (s) => (isOpenOrder(s) ? <StatusBadge status="warning" label={t(`${O}unpaid`)} size="sm" /> : <SaleStatusBadge s={s} />),
    card: "meta",
  };
  if (phone) {
    return [
      { key: "kind", header: t(`${O}col.kind`), sortable: false, value: (s) => kindText(s, t), card: "title" },
      { key: "total", header: t(`${O}col.total`), sortable: false, value: (s) => money(s.total, lang), card: "badge" },
      {
        key: "line",
        header: "",
        sortable: false,
        cell: (s) => (
          <chakra.span display="inline-flex" flexDirection="column" gap="0.5" color="ink.muted" data-testid={`order-card-${s.id}`}>
            <chakra.span>
              <chakra.span fontFamily="mono">{orderNo(s)}</chakra.span> · {clock(s)} · {person(s)}
            </chakra.span>
            <chakra.span>{payWords(s, t)}</chakra.span>
          </chakra.span>
        ),
        card: "meta",
      },
      status,
    ];
  }
  return [
    {
      key: "no",
      header: t(`${O}col.no`),
      sortable: false,
      value: (s) => orderNo(s),
      cell: (s) => (
        <Text textStyle="sm" fontFamily="mono" fontWeight="semibold" title={s.saleNo}>
          {orderNo(s)}
        </Text>
      ),
    },
    {
      key: "kind",
      header: t(`${O}col.kind`),
      sortable: false,
      value: (s) => kindText(s, t),
      cell: (s) => (
        <HStack gap="1.5" data-testid={`order-kind-${s.id}`}>
          <chakra.span color="ink.muted" display="inline-flex">
            {kindIcon(s)}
          </chakra.span>
          <Text textStyle="sm">{kindText(s, t)}</Text>
        </HStack>
      ),
    },
    { key: "who", header: t(`${O}col.who`), sortable: false, value: person },
    {
      key: "time",
      header: t(`${O}col.time`),
      sortable: false,
      value: (s) => Number(s.completedAt || s.createdAt),
      cell: (s) => <Text textStyle="sm" color="ink.muted" whiteSpace="nowrap">{clock(s)}</Text>,
    },
    {
      key: "total",
      header: t(`${O}col.total`),
      sortable: false,
      numeric: true,
      value: (s) => Number(s.total),
      cell: (s) => (
        <chakra.span fontWeight="semibold" fontVariantNumeric="tabular-nums" whiteSpace="nowrap">
          {money(s.total, lang)}
        </chakra.span>
      ),
    },
    { key: "pay", header: t(`${O}col.pay`), sortable: false, value: (s) => payWords(s, t), cell: (s) => <Text textStyle="sm" color="ink.muted" data-testid={`order-pay-${s.id}`}>{payWords(s, t)}</Text> },
    status,
    { key: "actions", header: "", sortable: false, cell: (s) => <RowMenu s={s} actions={actions} gates={gates} />, width: "3rem" },
  ];
}

// orderList: the pack's Pesanan (card R10, mockup resto_orders_1): "Belum
// bayar" (the open orders) after "Semua", the order-type chips, the columns.
export const orderList: PackOrderList = {
  chips: [{ value: "open", labelKey: `${O}chip.open`, request: { openOrders: true }, action: true }],
  kinds: [
    { value: "dine", labelKey: `${O}chip.dine`, request: { orderType: OrderType.DINE_IN } },
    { value: "takeaway", labelKey: `${O}chip.takeaway`, request: { orderType: OrderType.TAKEAWAY } },
    { value: "ojol", labelKey: `${O}chip.ojol`, request: { orderType: OrderType.OJOL } },
  ],
  columns,
};
