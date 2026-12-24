import { addDays, type Ymd } from "@wargasipil/san-ui-kit";

import { CUSTOM, type DayRange, localWindow } from "../../lib/period";
import { EntryKind, type MoneyTxn } from "./model";
import { addMonth, monthOf, monthWindow, unixAt } from "./time";

// What the Mutasi tab of a money account shows (the old statement's filters,
// P7): a period (this month at first; months, the year, everything, or a
// from–to range of days that may span many months) and one kind of movement.
// Plus where a row leads: the sale, the restock order, the other account of a
// transfer, the fixed asset or the tax. Pure functions, unit-tested.

export type StatementPreset = "thisMonth" | "lastMonth" | "last3Months" | "thisYear" | "all";
export const statementPresets: readonly StatementPreset[] = ["thisMonth", "lastMonth", "last3Months", "thisYear", "all"];
export const DEFAULT_PRESET: StatementPreset = "thisMonth";

export interface StatementPeriod {
  preset: StatementPreset | typeof CUSTOM;
  // range is the days picked (preset CUSTOM only).
  range: DayRange | null;
}

export const firstPeriod: StatementPeriod = { preset: DEFAULT_PRESET, range: null };

// statementPage is a 0-based page of the Mutasi tab as the server's limit /
// offset: the server pages the rows (newest first) and counts the total, so
// the tab never holds more than one page.
export const statementPage = (page: number, size: number) => ({ limit: size, offset: Math.max(0, page) * size });

// changeFilter is the filter after a change of the period or Jenis, and the
// page to show: always the first, since the total changes with the filter (a
// page 2 of the old filter may not exist in the new one).
export function changeFilter<F extends object>(filter: F, part: Partial<F>): { filter: F; page: number } {
  return { filter: { ...filter, ...part }, page: 0 };
}

// statementWindow is the period as the server's [from, to) unix window; 0 is
// an open end ("all": every movement the account ever had).
export function statementWindow(p: StatementPeriod, today: Ymd): { from: number; to: number } {
  const month = monthOf(today);
  switch (p.preset) {
    case "thisMonth":
      return monthWindow(month);
    case "lastMonth":
      return monthWindow(addMonth(month, -1));
    case "last3Months":
      return { from: monthWindow(addMonth(month, -2)).from, to: unixAt(addDays(today, 1)) };
    case "thisYear":
      return { from: unixAt({ year: today.year, month: 1, day: 1 }), to: unixAt(addDays(today, 1)) };
    case "all":
      return { from: 0, to: 0 };
    default: {
      if (!p.range) return monthWindow(month);
      const w = localWindow(p.range);
      return { from: Number(w.fromUnix), to: Number(w.toUnix) };
    }
  }
}

// The kinds the Jenis filter offers, each with the entry kinds it reads. A
// transfer and its fee are one choice; money the owner put in or took out
// (Modal / Prive) is another.
export type KindChoice =
  | "sale"
  | "saleRefund"
  | "receivable"
  | "supplierPayment"
  | "supplierRefund"
  | "transfer"
  | "capital"
  | "income"
  | "expense"
  | "adjustment"
  | "opening"
  | "fixedAsset"
  | "tax";

export const KIND_CHOICES: Readonly<Record<KindChoice, readonly EntryKind[]>> = {
  sale: [EntryKind.SALE],
  saleRefund: [EntryKind.SALE_REFUND],
  receivable: [EntryKind.RECEIVABLE],
  supplierPayment: [EntryKind.SUPPLIER_PAYMENT],
  supplierRefund: [EntryKind.SUPPLIER_REFUND],
  transfer: [EntryKind.TRANSFER, EntryKind.TRANSFER_FEE],
  capital: [EntryKind.CAPITAL],
  income: [EntryKind.INCOME],
  expense: [EntryKind.EXPENSE],
  adjustment: [EntryKind.ADJUSTMENT],
  opening: [EntryKind.OPENING_BALANCE],
  fixedAsset: [EntryKind.FIXED_ASSET],
  tax: [EntryKind.TAX_PAYMENT],
};

export const kindChoices = Object.keys(KIND_CHOICES) as KindChoice[];

// kindsOf is the request's kinds for a choice (none = every kind).
export const kindsOf = (k: KindChoice | null): EntryKind[] => (k ? [...KIND_CHOICES[k]] : []);

export const isKindChoice = (v: string | null | undefined): v is KindChoice => !!v && v in KIND_CHOICES;

// emptyHintKey: what the empty list suggests (another period, or the kind).
export const emptyHintKey = (p: StatementPeriod, kind: KindChoice | null) =>
  kind ? "statement.emptyHintKind" : p.preset === "all" ? "statement.emptyHintAll" : "statement.emptyHint";

export type DocKind = "sale" | "po" | "account" | "asset" | "tax" | "return" | "supplier";

export interface DocLink {
  kind: DocKind;
  href: string;
  // label is what the link reads (the number or the account's name); "" when
  // the page names it with a word ("Aset tetap", "Pajak").
  label: string;
}

export type LinkTxn = Pick<
  MoneyTxn,
  "kind" | "saleId" | "saleNo" | "purchaseOrderId" | "poNo" | "otherAccountId" | "otherAccountName" | "fixedAssetId" | "taxPaymentId" | "occurredAt"
> &
  Partial<Pick<MoneyTxn, "purchaseReturnId" | "returnNo" | "supplierId" | "supplierName">>;

// docLinkOf is where a statement row leads: a sale, its refund and a credit
// payment open the sale (Pesanan); a supplier payment its restock order; a
// transfer the other account; a fixed asset the Aset tetap page; a tax
// payment the Pajak page on that year; money a supplier paid back its
// supplier return, or (Cairkan saldo) the supplier's Retur & saldo tab. null
// when the row has no document
// (an opening balance, income, an expense, the owner's money, a check).
export function docLinkOf(x: LinkTxn): DocLink | null {
  switch (x.kind) {
    case EntryKind.SALE:
    case EntryKind.SALE_REFUND:
    case EntryKind.RECEIVABLE:
      return x.saleId ? { kind: "sale", href: `/orders/${x.saleId}`, label: x.saleNo } : null;
    case EntryKind.SUPPLIER_PAYMENT:
      return x.purchaseOrderId ? { kind: "po", href: `/purchasing/${x.purchaseOrderId}`, label: x.poNo } : null;
    case EntryKind.TRANSFER:
    case EntryKind.TRANSFER_FEE:
      return x.otherAccountId ? { kind: "account", href: `/cash-bank/${x.otherAccountId}`, label: x.otherAccountName } : null;
    case EntryKind.FIXED_ASSET:
      return x.fixedAssetId ? { kind: "asset", href: "/reports/fixed-assets", label: "" } : null;
    case EntryKind.SUPPLIER_REFUND:
      if (x.purchaseReturnId) return { kind: "return", href: `/supplier-returns/${x.purchaseReturnId}`, label: x.returnNo ?? "" };
      return x.supplierId ? { kind: "supplier", href: `/inventory/suppliers/${x.supplierId}?tab=returns`, label: x.supplierName ?? "" } : null;
    case EntryKind.TAX_PAYMENT: {
      if (!x.taxPaymentId) return null;
      const year = x.occurredAt > 0n ? new Date(Number(x.occurredAt) * 1000).getFullYear() : 0;
      return { kind: "tax", href: year ? `/reports/tax?year=${year}` : "/reports/tax", label: "" };
    }
    default:
      return null;
  }
}
