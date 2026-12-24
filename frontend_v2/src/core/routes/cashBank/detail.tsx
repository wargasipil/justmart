import { type DetailActions, type DetailTabTree, icons, type Lang, type WarningItem } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowLeftRightIcon,
  CalculatorIcon,
  CalendarRangeIcon,
  FlagIcon,
  LayoutGridIcon,
  ListChecksIcon,
  ListIcon,
} from "lucide-react";

import type { MoneyAccount } from "./model";

import { K, unixDayText } from "./format";
import { checkTabOf, typeOf } from "./ledger";
import type { AccountData } from "./queries";

// The detail page's tabs, warning and header actions (kit guidelines,
// "Detail pages", rules 1, 2, 3 and 6).

// tabsOf: the summary, then the Money group with the statement (its count is
// the movements the Mutasi list shows under its period and kind, so the two
// agree), Rekap (money in and out per day or month over a range: the old
// Laporan keuangan for this account) and the check tab, whose count of 1
// turns amber while the check is due.
export function tabsOf(t: TFunction, data: AccountData, statementCount?: number): DetailTabTree {
  const a = data.account;
  const check =
    typeOf(a.type) === "cash"
      ? { value: "count", label: t(`${K}tab.count`), icon: <CalculatorIcon /> }
      : { value: "reconcile", label: t(`${K}tab.reconcile`), icon: <ListChecksIcon /> };
  return [
    { value: "summary", label: t(`${K}tab.summary`), icon: <LayoutGridIcon /> },
    {
      label: t(`${K}tab.money`),
      tabs: [
        { value: "statement", label: t(`${K}tab.statement`), icon: <ListIcon />, ...(statementCount === undefined ? {} : { count: statementCount }) },
        { value: "recap", label: t(`${K}tab.recap`), icon: <CalendarRangeIcon /> },
        { ...check, ...(data.reconcileDue ? { count: 1, needsAction: true } : {}) },
      ],
    },
  ];
}

// warningsOf: an amber warning while the check is due (cash not counted for
// 7 days, a bank or wallet not reconciled for 30), linking to its tab.
// "Since" is the last check, or the opening day when there was none.
export function warningsOf(t: TFunction, lang: Lang, data: AccountData): WarningItem[] {
  const a = data.account;
  if (!data.reconcileDue) return [];
  const type = typeOf(a.type);
  const since = a.reconciledAt || data.openingAt || a.createdAt;
  return [
    {
      id: "check",
      severity: "soon",
      text: t(`${K}warn.${type}`, { date: unixDayText(since, lang) }),
      linkLabel: t(type === "cash" ? `${K}warn.count` : `${K}warn.reconcile`),
      tab: checkTabOf(type),
    },
  ];
}

export interface HeaderHandlers {
  move(): void;
  record(): void;
  edit(): void;
  // Saldo awal (v2.0.3): set or correct the opening balance.
  opening(): void;
  archive(): void;
  restore(): void;
}

// headerActions: Catat transaksi is the solid main action, Pindahkan the fast
// outline one; Ubah, Saldo awal and Arsipkan (red, it asks first) sit in
// "...". An
// archived account offers only Ubah and Pulihkan. Every one is a write, so
// Admin (canWrite false) gets none.
export function headerActions(t: TFunction, a: MoneyAccount, h: HeaderHandlers, canWrite = true): DetailActions {
  if (!canWrite) return {};
  const edit = { value: "edit", label: t(`${K}row.edit`), icon: <icons.edit />, onSelect: h.edit };
  if (!a.active) {
    return { more: [edit, { value: "restore", label: t(`${K}row.restore`), icon: <ArchiveRestoreIcon />, onSelect: h.restore }] };
  }
  return {
    main: { value: "record", label: t(`${K}record`), icon: <icons.add />, onSelect: h.record },
    others: [{ value: "move", label: t(`${K}moveShort`), icon: <ArrowLeftRightIcon />, onSelect: h.move }],
    more: [
      edit,
      { value: "opening", label: t(`${K}openingSet.menu`), icon: <FlagIcon />, onSelect: h.opening },
      { value: "archive", label: t(`${K}row.archive`), icon: <ArchiveIcon />, destructive: true, onSelect: h.archive },
    ],
  };
}
