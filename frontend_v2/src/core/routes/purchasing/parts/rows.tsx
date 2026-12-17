import { Box, Button, chakra, IconButton, Menu, Portal, Text } from "@chakra-ui/react";
import { type Column, icons, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ChevronRightIcon, CircleXIcon, CopyIcon, PackageCheckIcon, PencilIcon, PrinterIcon, SendIcon, Undo2Icon, WalletIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { canCancel, canEdit, canReturn, type NextAction, nextAction, orderedQty, receivedQty, statusKey, statusTone } from "../model/status";
import type { PoActions } from "../usePoActions";
import { dayMonth, K, money, receivedText, statusText } from "../words";
import type { Lang } from "@wargasipil/san-ui-kit";

export const actionIcons: Record<NextAction, ReactNode> = {
  send: <SendIcon />,
  receive: <PackageCheckIcon />,
  receiveRest: <PackageCheckIcon />,
  pay: <WalletIcon />,
};

export function runAction(a: NextAction, o: PurchaseOrder, actions: PoActions) {
  if (a === "send") actions.send(o);
  else if (a === "pay") actions.pay(o);
  else actions.receive(o);
}

// FastButton is a row's fast button; it follows the order's state: Kirim a
// draft, Terima the goods, Terima sisa, Bayar the bill; none once settled. On
// phones it is the card's full-width button.
export function FastButton({ o, actions, full = false }: { o: PurchaseOrder; actions: PoActions; full?: boolean }) {
  const { t } = useTranslation();
  const a = nextAction(o);
  if (!a) return null;
  const label = t(`${K}act.${a}`);
  return (
    <Button
      size={full ? "sm" : "xs"}
      variant="outline"
      w={full ? "full" : undefined}
      aria-label={t(`${K}actOf`, { action: label, no: o.poNo })}
      onClick={(e) => {
        e.stopPropagation();
        runAction(a, o, actions);
      }}
      data-testid={`fast-${o.poNo}`}
    >
      {actionIcons[a]}
      {label}
    </Button>
  );
}

// RowMenu is the "..." of a row: open, edit (drafts), duplicate, print,
// return goods (once some came in) and Batalkan PO last, in red, under a
// divider (while nothing came in). A click on it does not open the row.
export function RowMenu({ o, actions }: { o: PurchaseOrder; actions: PoActions }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t(`${K}rowMenu`, { no: o.poNo })}
          onClick={(e) => e.stopPropagation()}
          data-testid={`row-menu-${o.poNo}`}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(o)}>
              <ChevronRightIcon />
              {t(`${K}act.open`)}
            </Menu.Item>
            {canEdit(o) && (
              <Menu.Item value="edit" onSelect={() => actions.edit(o)}>
                <PencilIcon />
                {t("purchasing.editPo")}
              </Menu.Item>
            )}
            <Menu.Item value="duplicate" onSelect={() => actions.duplicate(o)}>
              <CopyIcon />
              {t(`${K}act.duplicate`)}
            </Menu.Item>
            <Menu.Item value="print" onSelect={() => actions.print(o)}>
              <PrinterIcon />
              {t(`${K}act.print`)}
            </Menu.Item>
            {canReturn(o) && (
              <Menu.Item value="return" onSelect={() => actions.returnGoods(o)}>
                <Undo2Icon />
                {t(`${K}act.return`)}
              </Menu.Item>
            )}
            {canCancel(o) && (
              <>
                <Menu.Separator />
                <Menu.Item value="cancel" color="red.fg" onSelect={() => actions.cancel(o)}>
                  <CircleXIcon />
                  {t(`${K}act.cancel`)}
                </Menu.Item>
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

export type PoColumn = "line" | "no" | "supplier" | "received" | "total" | "status" | "actions";

// badgeOf is an order's status badge; on phones a part-received order says
// how much came in ("Sebagian Diterima 50/90 box").
export function badgeOf(t: TFunction, o: PurchaseOrder, lang: Lang, phone: boolean) {
  const k = statusKey(o.status);
  const label = k === "partial" && phone ? `${statusText(t, o)} ${receivedText(t, o, lang)}` : statusText(t, o);
  return <StatusBadge status={statusTone(k)} label={label} size="sm" />;
}

function receivedCell(t: TFunction, o: PurchaseOrder, lang: Lang) {
  const all = orderedQty(o);
  const part = all ? receivedQty(o) / all : 0;
  return (
    <chakra.span display="flex" alignItems="center" gap="3">
      <Box w="20" h="1.5" rounded="full" bg="bg.muted" flexShrink={0} aria-hidden>
        <Box h="full" rounded="full" bg="brand.solid" w={`${Math.round(part * 100)}%`} />
      </Box>
      <chakra.span whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
        {receivedText(t, o, lang)}
      </chakra.span>
    </chakra.span>
  );
}

interface ColumnsOptions {
  t: TFunction;
  lang: Lang;
  actions: PoActions;
  phone: boolean;
  suppliers: ReadonlyMap<string, { name: string }> | undefined;
}

// columnsOf is the restock list (kit purchases example): the number with its
// day under it, the supplier, how much came in, the total, the status, then
// the fast button and the "...". A phone card shows the supplier and the
// total, "PO-… · day" with the status, and the fast button across the card.
// The server pages and sorts (newest first): no column sorts.
export function columnsOf({ t, lang, actions, phone, suppliers }: ColumnsOptions): Column<PurchaseOrder, PoColumn>[] {
  const supplierName = (o: PurchaseOrder) => suppliers?.get(o.supplierId)?.name ?? "—";
  const line: Column<PurchaseOrder, PoColumn>[] = phone
    ? [{ key: "line", header: "", sortable: false, cell: (o) => `${o.poNo} · ${dayMonth(o.createdAt, lang)}`, card: "meta" }]
    : [];
  return [
    ...line,
    {
      key: "no",
      header: t("purchasing.poNo"),
      sortable: false,
      cell: (o) => (
        <chakra.span display="block">
          <chakra.span fontFamily="mono" textStyle="sm" color="ink">
            {o.poNo}
          </chakra.span>
          <Text textStyle="xs" color="ink.muted">
            {dayMonth(o.createdAt, lang)}
          </Text>
        </chakra.span>
      ),
      card: phone ? "hidden" : "meta",
      width: "10rem",
    },
    { key: "supplier", header: t("purchasing.supplier"), sortable: false, cell: supplierName, card: "title" },
    { key: "received", header: t("purchasing.received"), sortable: false, cell: (o) => receivedCell(t, o, lang), card: "hidden" },
    {
      key: "total",
      header: t("purchasing.total"),
      sortable: false,
      numeric: true,
      cell: (o) => <chakra.span fontWeight="semibold">{money(o.orderedTotal, lang)}</chakra.span>,
      card: "value",
    },
    { key: "status", header: t("purchasing.status"), sortable: false, cell: (o) => badgeOf(t, o, lang, phone), card: "badge" },
    {
      key: "actions",
      header: "",
      sortable: false,
      cell: (o) =>
        phone ? (
          nextAction(o) && <FastButton o={o} actions={actions} full />
        ) : (
          <chakra.span display="flex" alignItems="center" justifyContent="flex-end" gap="1">
            <FastButton o={o} actions={actions} />
            <RowMenu o={o} actions={actions} />
          </chakra.span>
        ),
      card: "action",
      width: "10rem",
    },
  ];
}
