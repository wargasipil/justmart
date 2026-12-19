import { chakra, HStack, IconButton, Menu, Portal, Text } from "@chakra-ui/react";
import { type Column, icons, type Lang, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { BanknoteIcon, ChevronRightIcon, CopyIcon, MessageCircleIcon, PrinterIcon, Undo2Icon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { type Sale, SaleStatus } from "@gen/pos_iface/v1/sale_pb";

import { itemCount, itemsText, payKey, statusKey, statusTone } from "../model/orders";
import type { OrderActions } from "../useOrderActions";
import { K, money, saleMoment } from "../words";

export interface RowGates {
  // refundable: the sale may be refunded by this user now (role + window).
  refundable(s: Sale): boolean;
}

export const statusText = (t: TFunction, s: Sale) => t(`${K}status.${statusKey(s)}`);
// A sale paid through a sales channel (the platform paid it, card R9) names
// the channel ("GoFood") instead of "Non-tunai".
export const payText = (t: TFunction, s: Sale) => (s.channelName && !s.isCredit ? s.channelName : t(`${K}pay.${payKey(s)}`));
export const customerText = (t: TFunction, s: Sale) => s.customerName || t(`${K}walkIn`);

export function SaleStatusBadge({ s }: { s: Sale }) {
  const { t } = useTranslation();
  return <StatusBadge status={statusTone(statusKey(s))} label={statusText(t, s)} size="sm" />;
}

// RowMenu: open, print, WA, copy to the cashier, receive a payment on an
// owed credit sale, and Refund last in red (within the window, managers).
export function RowMenu({ s, actions, gates }: { s: Sale; actions: OrderActions; gates: RowGates }) {
  const { t } = useTranslation();
  const done = s.status === SaleStatus.COMPLETED;
  const owed = done && s.isCredit && s.outstanding > 0n;
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton variant="ghost" size="sm" color="brand.fg" aria-label={t(`${K}rowMenu`, { no: s.saleNo })} onClick={(e) => e.stopPropagation()} data-testid={`row-menu-${s.saleNo}`}>
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(s)}>
              <ChevronRightIcon />
              {t(`${K}open`)}
            </Menu.Item>
            {s.status !== SaleStatus.DRAFT && (
              <>
                <Menu.Item value="print" onSelect={() => actions.print(s)}>
                  <PrinterIcon />
                  {t(`${K}print`)}
                </Menu.Item>
                <Menu.Item value="wa" onSelect={() => actions.sendWa(s)}>
                  <MessageCircleIcon />
                  {t(`${K}sendWa`)}
                </Menu.Item>
              </>
            )}
            <Menu.Item value="copy" onSelect={() => actions.duplicate(s)}>
              <CopyIcon />
              {t(`${K}duplicate`)}
            </Menu.Item>
            {owed && (
              <Menu.Item value="receive" onSelect={() => actions.receive(s)}>
                <BanknoteIcon />
                {t(`${K}receive`)}
              </Menu.Item>
            )}
            {gates.refundable(s) && (
              <>
                <Menu.Separator />
                <Menu.Item value="refund" color="red.fg" onSelect={() => actions.refund(s)}>
                  <Undo2Icon />
                  {t(`${K}refund`)}
                </Menu.Item>
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

export type OrderColumn = "no" | "customer" | "items" | "pay" | "total" | "status" | "actions" | "line";

export interface ColumnsArgs {
  t: TFunction;
  lang: Lang;
  actions: OrderActions;
  gates: RowGates;
  cashiers?: Map<string, string>;
  phone: boolean;
}

// columnsOf: the table (desktop: No./waktu, Pelanggan, Item, Bayar, Total,
// Status, Struk + "...") or the cards (phones, the accepted m_sell: the
// customer and the total on top, the number and time, items and payment,
// the status badge).
export function columnsOf({ t, lang, actions, gates, cashiers, phone }: ColumnsArgs): Column<Sale, OrderColumn>[] {
  const cashier = (s: Sale) => cashiers?.get(s.cashierUserId) ?? "…";
  if (phone) {
    return [
      { key: "customer", header: t(`${K}col.customer`), sortable: false, value: (s) => customerText(t, s), card: "title" },
      { key: "total", header: t(`${K}col.total`), sortable: false, value: (s) => money(s.total, lang), card: "badge" },
      {
        key: "line",
        header: "",
        sortable: false,
        cell: (s) => {
          const m = saleMoment(s, lang);
          return (
            <chakra.span display="inline-flex" flexDirection="column" gap="0.5" color="ink.muted">
              <chakra.span>
                <chakra.span fontFamily="mono">{s.saleNo}</chakra.span> · {m.dayMonth} {m.time}
              </chakra.span>
              <chakra.span>{t(`${K}itemsPay`, { n: itemCount(s.items), pay: payText(t, s) })}</chakra.span>
            </chakra.span>
          );
        },
        card: "meta",
      },
      // no "Status" label on the card: the badge says it
      { key: "status", header: "", sortable: false, value: (s) => statusText(t, s), cell: (s) => <SaleStatusBadge s={s} />, card: "meta" },
    ];
  }
  return [
    {
      key: "no",
      header: t(`${K}col.no`),
      sortable: false,
      value: (s) => s.saleNo,
      cell: (s) => {
        const m = saleMoment(s, lang);
        return (
          <chakra.span display="block">
            <Text textStyle="sm" fontFamily="mono">
              {s.saleNo}
            </Text>
            <Text textStyle="xs" color="ink.muted" whiteSpace="nowrap">
              {t(`${K}when`, { date: m.dayMonth, time: m.time, cashier: cashier(s) })}
            </Text>
          </chakra.span>
        );
      },
    },
    { key: "customer", header: t(`${K}col.customer`), sortable: false, value: (s) => customerText(t, s) },
    {
      key: "items",
      header: t(`${K}col.items`),
      sortable: false,
      value: (s) => itemsText(s.items),
      cell: (s) => (
        <Text textStyle="sm" lineClamp={1} maxW="72" title={s.items.map((i) => i.productName).join(", ")}>
          {itemsText(s.items)}
        </Text>
      ),
    },
    { key: "pay", header: t(`${K}col.pay`), sortable: false, value: (s) => payText(t, s) },
    {
      key: "total",
      header: t(`${K}col.total`),
      sortable: false,
      numeric: true,
      value: (s) => Number(s.total),
      cell: (s) => (
        <chakra.span fontWeight="semibold" fontVariantNumeric="tabular-nums" whiteSpace="nowrap">
          {money(s.total, lang)}
        </chakra.span>
      ),
    },
    { key: "status", header: t(`${K}col.status`), sortable: false, value: (s) => statusText(t, s), cell: (s) => <SaleStatusBadge s={s} /> },
    {
      key: "actions",
      header: "",
      sortable: false,
      cell: (s) => (
        <HStack gap="1" justify="flex-end">
          {s.status !== SaleStatus.DRAFT && (
            <IconButton
              size="sm"
              variant="ghost"
              color="ink.muted"
              aria-label={t(`${K}receiptOf`, { no: s.saleNo })}
              title={t(`${K}receipt`)}
              onClick={(e) => {
                e.stopPropagation();
                actions.print(s);
              }}
            >
              <PrinterIcon />
            </IconButton>
          )}
          <RowMenu s={s} actions={actions} gates={gates} />
        </HStack>
      ),
      width: "6rem",
    },
  ];
}
