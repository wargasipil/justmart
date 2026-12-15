import { Button, chakra, IconButton, Menu, Portal, Stack } from "@chakra-ui/react";
import { type Column, icons, type Lang, type Status, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ClipboardListIcon, CopyIcon, WalletIcon } from "lucide-react";

import { POStatus, type PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { dayText, dueColor, dueOf, money, unixDay } from "./format";

// The columns of the Orders (PO) and Bills tabs (Detail pages rule 7).

const STATUS: Record<number, { key: string; badge: Status }> = {
  [POStatus.PO_STATUS_DRAFT]: { key: "draft", badge: "pending" },
  [POStatus.PO_STATUS_SENT]: { key: "sent", badge: "info" },
  [POStatus.PO_STATUS_PARTIALLY_RECEIVED]: { key: "partiallyReceived", badge: "warning" },
  [POStatus.PO_STATUS_RECEIVED]: { key: "received", badge: "passed" },
  [POStatus.PO_STATUS_CLOSED]: { key: "closed", badge: "passed" },
  [POStatus.PO_STATUS_VOIDED]: { key: "voided", badge: "skipped" },
};

export function PoStatusBadge({ status, t }: { status: POStatus; t: TFunction }) {
  const s = STATUS[status];
  if (!s) return <chakra.span color="ink.muted">—</chakra.span>;
  return <StatusBadge status={s.badge} size="sm" label={t(`purchasing.states.${s.key}`)} />;
}

const mono = (text: string) => (
  <chakra.span fontFamily="mono" textStyle="sm" color="ink">
    {text}
  </chakra.span>
);

const amount = (v: bigint, lang: Lang, strong = false) => (
  <chakra.span whiteSpace="nowrap" fontVariantNumeric="tabular-nums" fontWeight={strong ? "semibold" : undefined}>
    {money(v, lang)}
  </chakra.span>
);

export type OrderColumn = "no" | "date" | "items" | "status" | "total";

// orderColumns: the PO number, the day it was made, its lines, its status
// and its total (right). The server pages the tab, so columns do not sort.
export function orderColumns(t: TFunction, lang: Lang): Column<PurchaseOrder, OrderColumn>[] {
  return [
    { key: "no", header: t("purchasing.poNo"), cell: (o) => mono(o.poNo), sortable: false, card: "title" },
    { key: "date", header: t("purchasing.created"), cell: (o) => dayText(unixDay(o.createdAt), lang), sortable: false },
    { key: "items", header: t("purchasing.items"), cell: (o) => o.items.length, numeric: true, sortable: false, card: "hidden" },
    { key: "status", header: t("purchasing.status"), cell: (o) => <PoStatusBadge status={o.status} t={t} />, sortable: false, card: "badge" },
    { key: "total", header: t("purchasing.total"), cell: (o) => amount(o.orderedTotal, lang), numeric: true, sortable: false },
  ];
}

export interface BillActions {
  pay(po: PurchaseOrder): void;
  open(po: PurchaseOrder): void;
  copy(po: PurchaseOrder): void;
}

function BillEnd({ po, actions, t }: { po: PurchaseOrder; actions: BillActions; t: TFunction }) {
  return (
    <chakra.span display="flex" alignItems="center" justifyContent="flex-end" gap="1">
      <Button
        size="xs"
        variant="outline"
        aria-label={t("v2.suppliers.bill.payLabel", { po: po.poNo })}
        onClick={(e) => {
          e.stopPropagation();
          actions.pay(po);
        }}
      >
        <WalletIcon />
        {t("purchasing.actions.pay")}
      </Button>
      <Menu.Root positioning={{ placement: "bottom-end" }}>
        <Menu.Trigger asChild>
          <IconButton
            variant="ghost"
            size="sm"
            color="brand.fg"
            aria-label={t("v2.suppliers.bill.menu", { po: po.poNo })}
            onClick={(e) => e.stopPropagation()}
          >
            <icons.more />
          </IconButton>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
              <Menu.Item value="order" onSelect={() => actions.open(po)}>
                <ClipboardListIcon />
                {t("v2.suppliers.bill.showOrder")}
              </Menu.Item>
              <Menu.Item value="copy" onSelect={() => actions.copy(po)}>
                <CopyIcon />
                {t("v2.suppliers.bill.copy")}
              </Menu.Item>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </chakra.span>
  );
}

export type BillColumn = "po" | "received" | "due" | "left" | "status" | "actions";

const dueSort = (po: PurchaseOrder) => po.dueAt || "9999-12-31";

// billColumns: the PO, the day the goods came in, the due day (red and bold
// with how late, amber when due soon), what is left (right), paid nothing /
// part paid, then Pay (managers) and the "...".
export function billColumns(t: TFunction, lang: Lang, actions: BillActions, canPay: boolean): Column<PurchaseOrder, BillColumn>[] {
  const dueCell = (po: PurchaseOrder) => {
    const due = dueOf(po.dueAt);
    if (!due.day) return <chakra.span color="ink.muted">—</chakra.span>;
    return (
      <Stack as="span" gap="0">
        <chakra.span color={dueColor(due.state)} fontWeight={due.state === "late" ? "bold" : "normal"} whiteSpace="nowrap">
          {dayText(due.day, lang)}
        </chakra.span>
        {due.state === "late" && (
          <chakra.span textStyle="xs" color="red.fg">
            {t("v2.suppliers.bill.late", { count: due.days })}
          </chakra.span>
        )}
      </Stack>
    );
  };
  const cols: Column<PurchaseOrder, BillColumn>[] = [
    { key: "po", header: t("purchasing.poNo"), value: (po) => po.poNo, cell: (po) => mono(po.poNo), card: "title" },
    {
      key: "received",
      header: t("purchasing.received"),
      value: (po) => Number(po.receivedAt),
      cell: (po) => dayText(unixDay(po.receivedAt), lang),
    },
    { key: "due", header: t("purchasing.dueAt"), value: dueSort, cell: dueCell },
    { key: "left", header: t("purchasing.remaining"), value: (po) => Number(po.outstanding), cell: (po) => amount(po.outstanding, lang, true), numeric: true },
    {
      key: "status",
      header: t("purchasing.status"),
      value: (po) => (po.paidAmount > 0n ? 1 : 0),
      cell: (po) =>
        po.paidAmount > 0n ? (
          <StatusBadge status="warning" size="sm" label={t("v2.suppliers.bill.partial")} />
        ) : (
          <StatusBadge status="failed" size="sm" label={t("v2.suppliers.bill.unpaid")} />
        ),
      card: "badge",
    },
  ];
  if (canPay) {
    cols.push({ key: "actions", header: "", cell: (po) => <BillEnd po={po} actions={actions} t={t} />, sortable: false, width: "7.5rem", card: "badge" });
  }
  return cols;
}
