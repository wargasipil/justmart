import { create } from "@bufbuild/protobuf";
import { pageRange } from "@wargasipil/san-ui-kit";
import { describe, expect, it } from "vitest";

import { AccountEntrySchema, FinanceReportRowSchema } from "@gen/finance_iface/v1/finance_pb";

import { CUSTOM } from "../../lib/period";
import { EntryKind, txnOf } from "./model";
import { MOVEMENTS, periodName, recapCsv, recapTotals, recapWindow, shownMovements } from "./recap";
import { changeFilter, docLinkOf, emptyHintKey, kindsOf, type StatementPeriod, statementPage, statementWindow } from "./statementFilter";
import { unixAt } from "./time";

const today = { year: 2026, month: 12, day: 18 };
const at = (y: number, m: number, d: number) => unixAt({ year: y, month: m, day: d });

describe("Mutasi period and kind", () => {
  it("the period choices and a range over many months read the right window @FIN-31", () => {
    expect(statementWindow({ preset: "thisMonth", range: null }, today)).toEqual({ from: at(2026, 12, 1), to: at(2027, 1, 1) });
    expect(statementWindow({ preset: "lastMonth", range: null }, today)).toEqual({ from: at(2026, 11, 1), to: at(2026, 12, 1) });
    expect(statementWindow({ preset: "last3Months", range: null }, today)).toEqual({ from: at(2026, 10, 1), to: at(2026, 12, 19) });
    expect(statementWindow({ preset: "thisYear", range: null }, today)).toEqual({ from: at(2026, 1, 1), to: at(2026, 12, 19) });
    // everything: both ends open
    expect(statementWindow({ preset: "all", range: null }, today)).toEqual({ from: 0, to: 0 });
    // a range of days picked on the calendar, here over three months, both ends included
    const range = { from: { year: 2026, month: 9, day: 15 }, to: { year: 2026, month: 11, day: 2 } };
    expect(statementWindow({ preset: CUSTOM, range }, today)).toEqual({ from: at(2026, 9, 15), to: at(2026, 11, 3) });
    // Jenis: one choice, some read two entry kinds (a transfer and its fee)
    expect(kindsOf(null)).toEqual([]);
    expect(kindsOf("sale")).toEqual([EntryKind.SALE]);
    expect(kindsOf("transfer")).toEqual([EntryKind.TRANSFER, EntryKind.TRANSFER_FEE]);
    expect(kindsOf("tax")).toEqual([EntryKind.TAX_PAYMENT]);
    // the empty list says what to change
    expect(emptyHintKey({ preset: "thisMonth", range: null }, "sale")).toBe("statement.emptyHintKind");
    expect(emptyHintKey({ preset: "all", range: null }, null)).toBe("statement.emptyHintAll");
    expect(emptyHintKey({ preset: "lastMonth", range: null }, null)).toBe("statement.emptyHint");
  });
});

describe("statement row links", () => {
  const txn = (init: Parameters<typeof create<typeof AccountEntrySchema>>[1]) => txnOf(create(AccountEntrySchema, init), new Map([["acc-2", "Bank BCA"]]));

  it("a row leads to its sale, restock order, other account, fixed asset or tax @FIN-32", () => {
    expect(docLinkOf(txn({ kind: EntryKind.SALE, saleId: "s1", saleNo: "INV-0007" }))).toEqual({ kind: "sale", href: "/orders/s1", label: "INV-0007" });
    expect(docLinkOf(txn({ kind: EntryKind.SALE_REFUND, saleId: "s1", saleNo: "INV-0007" }))?.href).toBe("/orders/s1");
    expect(docLinkOf(txn({ kind: EntryKind.RECEIVABLE, saleId: "s2", saleNo: "INV-0009" }))?.href).toBe("/orders/s2");
    expect(docLinkOf(txn({ kind: EntryKind.SUPPLIER_PAYMENT, purchaseOrderId: "po1", poNo: "PO-2026-0003" }))).toEqual({
      kind: "po",
      href: "/purchasing/po1",
      label: "PO-2026-0003",
    });
    expect(docLinkOf(txn({ kind: EntryKind.TRANSFER, counterAccountId: "acc-2", amount: -5000n }))).toEqual({
      kind: "account",
      href: "/cash-bank/acc-2",
      label: "Bank BCA",
    });
    expect(docLinkOf(txn({ kind: EntryKind.FIXED_ASSET, fixedAssetId: "fa1" }))?.href).toBe("/reports/fixed-assets");
    const taxDay = BigInt(at(2025, 3, 14));
    expect(docLinkOf(txn({ kind: EntryKind.TAX_PAYMENT, taxPaymentId: "tp1", occurredAt: taxDay }))?.href).toBe("/reports/tax?year=2025");
    // no document: an opening balance, an expense, the owner's money, a check
    for (const kind of [EntryKind.OPENING_BALANCE, EntryKind.EXPENSE, EntryKind.INCOME, EntryKind.CAPITAL, EntryKind.ADJUSTMENT]) {
      expect(docLinkOf(txn({ kind }))).toBeNull();
    }
    // a sale row with no sale behind it (never in practice) leads nowhere
    expect(docLinkOf(txn({ kind: EntryKind.SALE }))).toBeNull();
  });

  it("money a supplier paid back has its own Jenis and leads to the return, or the supplier for Cairkan saldo @FIN-61", () => {
    expect(kindsOf("supplierRefund")).toEqual([EntryKind.SUPPLIER_REFUND]);
    // Rekap has its column too, so the movements add up to the change.
    expect(MOVEMENTS).toContain("supplierRefunds");
    expect(
      docLinkOf(txn({ kind: EntryKind.SUPPLIER_REFUND, purchaseReturnId: "r1", returnNo: "RTN-2026-0004", supplierId: "s1", supplierName: "PBF Sehat" })),
    ).toEqual({ kind: "return", href: "/supplier-returns/r1", label: "RTN-2026-0004" });
    expect(docLinkOf(txn({ kind: EntryKind.SUPPLIER_REFUND, supplierId: "s1", supplierName: "PBF Sehat" }))).toEqual({
      kind: "supplier",
      href: "/inventory/suppliers/s1?tab=returns",
      label: "PBF Sehat",
    });
  });
});

describe("Rekap", () => {
  const row = (period: string, init: Partial<Record<(typeof MOVEMENTS)[number] | "openingBalance" | "change" | "closingBalance", bigint>>) =>
    create(FinanceReportRowSchema, { period, ...init });

  it("shows the kinds that moved, totals in and out, a Total line, and at most 366 days @FIN-33", () => {
    const rows = [
      row("2026-12-01", { openingBalance: 100_000n, sales: 50_000n, expenses: -20_000n, change: 30_000n, closingBalance: 130_000n }),
      row("2026-12-02", { openingBalance: 130_000n, transfers: -40_000n, change: -40_000n, closingBalance: 90_000n }),
      row("2026-12-03", { openingBalance: 90_000n, transfers: 40_000n, change: 40_000n, closingBalance: 130_000n }),
    ];
    const total = row("", { openingBalance: 100_000n, sales: 50_000n, expenses: -20_000n, change: 30_000n, closingBalance: 130_000n });
    // a transfer that nets to 0 over the range still shows: days had one
    expect(shownMovements(rows)).toEqual(["sales", "transfers", "expenses"]);
    expect(recapTotals(rows, total)).toEqual({ opening: 100_000n, change: 30_000n, closing: 130_000n, moneyIn: 90_000n, moneyOut: 60_000n });

    const csv = recapCsv(rows, total, { total: "Total", period: (p) => periodName(p, "id") });
    expect(csv).toHaveLength(4);
    expect(csv[0]).toMatchObject({ period: "1 Des 2026", opening: "100000", sales: "50000", expenses: "-20000", closing: "130000" });
    // every movement column is in the file, the quiet ones too
    for (const m of MOVEMENTS) expect(csv[0]).toHaveProperty(m);
    expect(csv[3]).toMatchObject({ period: "Total", change: "30000" });

    expect(periodName("2026-12", "id")).toBe("Desember 2026");
    expect(periodName("2026-12", "en")).toBe("December 2026");

    // the range: this month, or a long one cut to its last 366 days
    expect(recapWindow({ preset: "thisMonth", range: null }, today)).toEqual({ from: at(2026, 12, 1), to: at(2027, 1, 1), capped: false });
    const long = recapWindow({ preset: CUSTOM, range: { from: { year: 2024, month: 1, day: 1 }, to: { year: 2026, month: 12, day: 18 } } }, today);
    expect(long.capped).toBe(true);
    expect(long.to).toBe(at(2026, 12, 19));
    expect(long.from).toBe(at(2025, 12, 18));
    const year = recapWindow({ preset: "thisYear", range: null }, today);
    expect(year.capped).toBe(false);
  });
});

describe("Mutasi pages", () => {
  it("pages 40 rows at a time and any filter change goes back to the first page @FIN-48", () => {
    // 50 movements: page 1 = the 40 newest, page 2 = the 10 older ones.
    expect(statementPage(0, 40)).toEqual({ limit: 40, offset: 0 });
    expect(statementPage(1, 40)).toEqual({ limit: 40, offset: 40 });
    expect(pageRange(1, 40, 50)).toEqual({ from: 1, to: 40, total: 50 });
    expect(pageRange(2, 40, 50)).toEqual({ from: 41, to: 50, total: 50 });
    // a negative page never asks for a negative offset
    expect(statementPage(-1, 40).offset).toBe(0);
    // on page 2, a new Jenis or a new period starts again at page 1
    const filter: { period: StatementPeriod; kind: string | null } = { period: { preset: "thisMonth", range: null }, kind: null };
    expect(changeFilter(filter, { kind: "transfer" })).toEqual({ filter: { ...filter, kind: "transfer" }, page: 0 });
    expect(changeFilter(filter, { period: { preset: "all", range: null } }).page).toBe(0);
  });
});
