import { create } from "@bufbuild/protobuf";
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { AccountEntrySchema, AccountType, FinancialAccountSchema } from "@gen/finance_iface/v1/finance_pb";

import { maskNumber } from "./ledger";
import { accountOf, EntryKind, type MoneyTxn, txnOf } from "./model";
import { monthsBetween, monthWindow, unixAt } from "./time";
import { describe as word, fullText, kindWord, lastLine, subLine } from "./words";
import id from "./texts.id.json";

// t reads the screen's Indonesian texts like i18next does ({{var}}, _one /
// _other plurals); a missing key comes back as the key.
const t = ((key: string, vars: Record<string, unknown> = {}) => {
  const path = key.replace(/^v2\.cashBank\./, "").split(".");
  const last = path.pop()!;
  let node: unknown = id;
  for (const p of path) node = (node as Record<string, unknown>)?.[p];
  const leaf = node as Record<string, string> | undefined;
  const count = vars.count as number | undefined;
  const text = leaf?.[last] ?? (count !== undefined ? leaf?.[`${last}_${count === 1 ? "one" : "other"}`] : undefined);
  if (text === undefined) return key;
  return text.replace(/\{\{(\w+)\}\}/g, (_, v: string) => String(vars[v] ?? ""));
}) as unknown as TFunction;

const txn = (patch: Partial<MoneyTxn>): MoneyTxn => ({ ...txnOf(create(AccountEntrySchema, {})), ...patch });

describe("keterangan", () => {
  it("words the system's postings", () => {
    expect(word(txn({ kind: EntryKind.SALE, saleNo: "PJ-2026-0012" }), t).main).toBe("Penjualan PJ-2026-0012");
    expect(word(txn({ kind: EntryKind.RECEIVABLE, saleNo: "PJ-2026-0013" }), t).main).toBe("Pelunasan piutang PJ-2026-0013");
    expect(fullText(word(txn({ kind: EntryKind.SUPPLIER_PAYMENT, poNo: "PO-2026-0003", note: "Termin 1" }), t))).toBe("Bayar PO-2026-0003 · Termin 1");
    expect(word(txn({ kind: EntryKind.TRANSFER, amount: -5n, otherAccountName: "Brankas" }), t).main).toBe("Pindah ke Brankas");
    expect(word(txn({ kind: EntryKind.TRANSFER, amount: 5n, otherAccountName: "Laci kasir" }), t).main).toBe("Pindahan dari Laci kasir");
    expect(word(txn({ kind: EntryKind.OPENING_BALANCE }), t).main).toBe("Saldo awal");
    expect(word(txn({ kind: EntryKind.ADJUSTMENT, note: "biaya admin" }), t)).toEqual({ main: "Selisih pencocokan", sub: "biaya admin" });
  });

  it("words money a supplier paid back: the return and the supplier, or Cairkan saldo @FIN-61", () => {
    expect(word(txn({ kind: EntryKind.SUPPLIER_REFUND, amount: 900n, returnNo: "RTN-2026-0004", supplierName: "PBF Sehat" }), t)).toEqual({
      main: "Uang kembali retur RTN-2026-0004",
      sub: "PBF Sehat",
    });
    expect(word(txn({ kind: EntryKind.SUPPLIER_REFUND, amount: 400n, supplierName: "PBF Sehat", note: "tunai dari sales" }), t)).toEqual({
      main: "Cairkan saldo pemasok",
      sub: "PBF Sehat · tunai dari sales",
    });
    expect(kindWord(EntryKind.SUPPLIER_REFUND, 400n, t)).toBe("Uang kembali pemasok");
  });

  it("words the owner's own money by its sign, the note first", () => {
    expect(word(txn({ kind: EntryKind.CAPITAL, amount: 100n }), t).main).toBe("Modal masuk");
    expect(word(txn({ kind: EntryKind.CAPITAL, amount: -100n, note: "Bayar sekolah" }), t)).toEqual({
      main: "Bayar sekolah",
      sub: "Prive",
    });
  });

  it("words income and expenses by their category, the note first", () => {
    expect(word(txn({ kind: EntryKind.EXPENSE, amount: -350_000n, categoryName: "Listrik & air" }), t)).toEqual({ main: "Listrik & air", sub: undefined });
    expect(word(txn({ kind: EntryKind.EXPENSE, amount: -1n, categoryName: "Listrik & air", note: "PLN Desember", counterparty: "PLN" }), t)).toEqual({
      main: "PLN Desember",
      sub: "Listrik & air · PLN",
    });
    expect(word(txn({ kind: EntryKind.INCOME, amount: 50_000n, categoryName: "Lain-lain" }), t).main).toBe("Lain-lain");
    expect(word(txn({ kind: EntryKind.INCOME, amount: 1n }), t).main).toBe("Pemasukan");
    expect(word(txn({ kind: EntryKind.TRANSFER_FEE, amount: -6_500n }), t).main).toBe("Biaya transfer");
  });

  it("words a cancellation by what it undoes, its reason under it", () => {
    expect(
      word(txn({ kind: EntryKind.EXPENSE, amount: 350_000n, categoryName: "Listrik & air", reversalOfId: "e1", note: "salah catat" }), t),
    ).toEqual({ main: "Pembatalan Listrik & air", sub: "salah catat" });
    expect(word(txn({ kind: EntryKind.CAPITAL, amount: 100n, reversalOfId: "c1" }), t).main).toBe("Pembatalan Prive");
    expect(word(txn({ kind: EntryKind.TRANSFER, amount: 5n, otherAccountName: "BCA", reversalOfId: "t1" }), t).main).toBe("Pembatalan Pindah ke BCA");
  });

  it("names the new kinds in one word", () => {
    expect(kindWord(EntryKind.INCOME, 1n, t)).toBe("Pemasukan");
    expect(kindWord(EntryKind.EXPENSE, -1n, t)).toBe("Pengeluaran");
    expect(kindWord(EntryKind.TRANSFER_FEE, -1n, t)).toBe("Biaya transfer");
  });

  it("names a fixed asset bought or disposed of and a tax payment", () => {
    expect(kindWord(EntryKind.FIXED_ASSET, -1n, t)).toBe("Aset tetap");
    expect(kindWord(EntryKind.FIXED_ASSET, 1n, t)).toBe("Pelepasan aset");
    expect(kindWord(EntryKind.TAX_PAYMENT, -1n, t)).toBe("Setoran pajak");
    expect(word(txn({ kind: EntryKind.FIXED_ASSET, amount: -5_000_000n, note: "Kulkas obat" }), t)).toEqual({
      main: "Beli aset tetap",
      sub: "Kulkas obat",
    });
    expect(word(txn({ kind: EntryKind.TAX_PAYMENT, amount: -50_000n }), t).main).toBe("Setoran pajak (PPh Final)");
  });

  it("reads the cancellation links off the entry", () => {
    const e = txnOf(create(AccountEntrySchema, { kind: EntryKind.EXPENSE, reversedById: "r1", categoryName: "Sewa", originalOccurredAt: 5n }));
    expect(e.reversedById).toBe("r1");
    expect(e.categoryName).toBe("Sewa");
    expect(e.originalOccurredAt).toBe(5n);
  });
});

describe("accounts", () => {
  const wire = (patch: object) => create(FinancialAccountSchema, { id: "a1", type: AccountType.BANK, ...patch });
  const takings = [{ warehouseId: "w", warehouseCode: "MAIN", warehouseName: "Utama", cashAccountId: "cash1", nonCashAccountId: "a1" }];

  it("reads the server's account and which sales post into it", () => {
    const a = accountOf(wire({ holderName: "Apotek Sehat", description: "Rekening utama" }), takings as never);
    expect(a.holder).toBe("Apotek Sehat");
    expect(a.note).toBe("Rekening utama");
    expect(a.usedForNonCash).toBe(true);
    expect(a.usedForCash).toBe(false);
    expect(a.active).toBe(true);
  });

  it("masks the number and names the holder and the sales it takes", () => {
    expect(maskNumber("0123 4567 7890")).toBe("•••• 7890");
    expect(maskNumber("123")).toBe("123");
    expect(subLine(accountOf(wire({ accountNumber: "0123 4567 7890", holderName: "Apotek Sehat" })), t)).toBe("•••• 7890 · a.n. Apotek Sehat");
    expect(subLine(accountOf(wire({ id: "cash1", type: AccountType.CASH }), takings as never), t)).toBe("Dipakai untuk penjualan tunai");
    expect(subLine(accountOf(wire({ type: AccountType.EWALLET })), t)).toBe("Dompet digital");
  });

  it("says the last movement and when", () => {
    const now = new Date(2026, 11, 13, 15, 10);
    const at = (day: number) => BigInt(unixAt({ year: 2026, month: 12, day }, 9));
    const a = accountOf(wire({}));
    expect(lastLine(a, t, now)).toBe("Belum ada mutasi");
    expect(lastLine({ ...a, lastActivityAt: at(13), lastActivityKind: EntryKind.SALE }, t, now)).toBe("Penjualan hari ini");
    expect(lastLine({ ...a, lastActivityAt: at(12), lastActivityKind: EntryKind.SUPPLIER_PAYMENT }, t, now)).toBe("Bayar pemasok kemarin");
    expect(lastLine({ ...a, lastActivityAt: at(10), lastActivityKind: EntryKind.TRANSFER, lastActivityAmount: -1n }, t, now)).toBe(
      "Pindah keluar 3 hari lalu",
    );
  });
});

describe("months", () => {
  it("lists the statement's months newest first and windows a month", () => {
    expect(monthsBetween({ year: 2026, month: 11 }, { year: 2027, month: 1 })).toEqual([
      { year: 2027, month: 1 },
      { year: 2026, month: 12 },
      { year: 2026, month: 11 },
    ]);
    const w = monthWindow({ year: 2026, month: 12 });
    expect(w.to - w.from).toBe(31 * 86_400);
  });
});
