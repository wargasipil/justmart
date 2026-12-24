import type { DetailActions, DetailTabTree, Lang, WarningItem } from "@wargasipil/san-ui-kit";
import { icons } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ClipboardListIcon,
  FilePlusIcon,
  HandshakeIcon,
  Undo2Icon,
  LayoutGridIcon,
  PackageIcon,
  WalletIcon,
} from "lucide-react";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";
import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { dayText, dueOf, money } from "./format";

// A supplier's tabs, warnings and header actions (kit guidelines, "Detail
// pages", rules 1, 2, 3 and 6).

export interface TabCounts {
  orders?: number;
  // bills with something left; due = one of them is late or due soon.
  bills: number;
  due: boolean;
  prices?: number;
  agreements?: number;
  // Retur & saldo (card RT2): open returns; credit = the supplier holds some.
  returns?: number;
}

const count = (n: number | undefined) => (n === undefined ? {} : { count: n });

// tabsOf: the summary, then the Purchasing group with the POs, the bills,
// the products with their last price and the agreed prices.
export function tabsOf(t: TFunction, c: TabCounts): DetailTabTree {
  return [
    { value: "summary", label: t("v2.suppliers.tab.summary"), icon: <LayoutGridIcon /> },
    {
      label: t("v2.suppliers.tab.buying"),
      tabs: [
        { value: "orders", label: t("v2.suppliers.tab.orders"), icon: <ClipboardListIcon />, ...count(c.orders) },
        {
          value: "bills",
          label: t("v2.suppliers.tab.bills"),
          icon: <WalletIcon />,
          ...(c.bills > 0 ? { count: c.bills, needsAction: c.due } : {}),
        },
        { value: "returns", label: t("v2.supplierReturns.credit.tab"), icon: <Undo2Icon />, ...count(c.returns) },
        { value: "prices", label: t("v2.suppliers.tab.prices"), icon: <PackageIcon />, ...count(c.prices) },
        { value: "agreements", label: t("inventory.priceAgreements.supplierSection"), icon: <HandshakeIcon />, ...count(c.agreements) },
      ],
    },
  ];
}

// warningsOf: a red warning per bill past its due day (jatuh tempo) and an
// amber one per bill due within a week, each linking to the bills tab.
export function warningsOf(t: TFunction, lang: Lang, bills: readonly PurchaseOrder[]): WarningItem[] {
  return bills.flatMap((b): WarningItem[] => {
    const due = dueOf(b.dueAt);
    const amount = money(b.outstanding, lang);
    const link = { linkLabel: t("v2.suppliers.warn.link"), tab: "bills" };
    if (due.state === "late") {
      return [{ id: b.id, severity: "urgent", text: t("v2.suppliers.warn.late", { po: b.poNo, amount, count: due.days }), ...link }];
    }
    if (due.state === "soon") {
      return [{ id: b.id, severity: "soon", text: t("v2.suppliers.warn.soon", { po: b.poNo, amount, date: dayText(due.day, lang) }), ...link }];
    }
    return [];
  });
}

export interface HeaderHandlers {
  pay(): void;
  newPo(): void;
  edit(): void;
  archive(): void;
  restore(): void;
}

// headerActions: New PO is the solid main action, Pay the fast outline one
// while a bill is open; Edit and Archive (red, it asks first) sit in "...".
// An archived supplier offers Restore there instead and no new PO.
export function headerActions(t: TFunction, s: Supplier, owing: boolean, h: HeaderHandlers): DetailActions {
  const last = s.active
    ? { value: "archive", label: t("common.archive"), icon: <ArchiveIcon />, destructive: true, onSelect: h.archive }
    : { value: "restore", label: t("common.unarchive"), icon: <ArchiveRestoreIcon />, onSelect: h.restore };
  return {
    main: s.active ? { value: "newPo", label: t("purchasing.newPo"), icon: <FilePlusIcon />, onSelect: h.newPo } : undefined,
    others: owing && s.active ? [{ value: "pay", label: t("purchasing.actions.pay"), icon: <WalletIcon />, onSelect: h.pay }] : [],
    more: [{ value: "edit", label: t("common.edit"), icon: <icons.edit />, onSelect: h.edit }, last],
  };
}
