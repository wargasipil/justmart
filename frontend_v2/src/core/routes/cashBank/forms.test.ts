import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { AccountEntrySchema, AccountType, EntryKind, ListAccountEntriesResponseSchema } from "@gen/finance_iface/v1/finance_pb";

import { balancesAfter, CAPITAL, checkAccount, checkCategoryName, checkRecord, checkTransfer, recordKindOf, type RecordForm, type TransferForm } from "./forms";
import { monthFlows, reconcileDue, reversible } from "./model";

const balances: Record<string, number> = { drawer: 2_450_000, bank: 10_000_000 };
const balance = (id: string) => balances[id] ?? 0;
const transfer = (patch: Partial<TransferForm>): TransferForm => ({
  from: "drawer",
  to: "bank",
  amount: 1_000_000,
  fee: null,
  when: new Date(),
  note: "",
  ...patch,
});

describe("checkTransfer", () => {
  it("passes a good transfer, even past the source's balance (a balance may go below zero)", () => {
    expect(checkTransfer(transfer({}))).toEqual({});
    expect(checkTransfer(transfer({ amount: 9_000_000 }))).toEqual({});
  });

  it("asks for both accounts and two different ones", () => {
    expect(checkTransfer(transfer({ from: null, to: null }))).toMatchObject({ from: { key: "fromRequired" }, to: { key: "toRequired" } });
    expect(checkTransfer(transfer({ to: "drawer" })).to).toEqual({ key: "sameAccount" });
  });

  it("wants an amount above 0 and a date", () => {
    expect(checkTransfer(transfer({ amount: 0 })).amount).toEqual({ key: "amountRequired" });
    expect(checkTransfer(transfer({ when: null })).when).toEqual({ key: "whenRequired" });
  });

  it("takes an optional fee of 0 or more @FIN-22", () => {
    expect(checkTransfer(transfer({ fee: 0 }))).toEqual({});
    expect(checkTransfer(transfer({ fee: 6_500 }))).toEqual({});
    expect(checkTransfer(transfer({ fee: -1 })).fee).toEqual({ key: "feeInvalid" });
  });

  it("shows both balances after the move, the fee off the source @FIN-22", () => {
    expect(balancesAfter(transfer({}), balance)).toEqual({ from: 1_450_000, to: 11_000_000 });
    expect(balancesAfter(transfer({ fee: 6_500 }), balance)).toEqual({ from: 1_443_500, to: 11_000_000 });
    expect(balancesAfter(transfer({ to: "drawer" }), balance).to).toBeNull();
  });
});

describe("checkRecord", () => {
  const choices = ["cat-listrik", "cat-gaji"];
  const form = (patch: Partial<RecordForm>): RecordForm => ({
    direction: "out",
    account: "bank",
    amount: 1_450_000,
    category: "cat-listrik",
    day: { year: 2026, month: 12, day: 5 },
    note: "",
    ...patch,
  });

  it("passes an expense of a listed category and the owner's own money either way", () => {
    expect(checkRecord(form({}), choices)).toEqual({});
    expect(checkRecord(form({ category: CAPITAL }), choices)).toEqual({});
    expect(checkRecord(form({ direction: "in", category: CAPITAL }), [])).toEqual({});
  });

  it("wants a category of the chosen list (required; not an archived or other list's one) @FIN-23", () => {
    expect(checkRecord(form({ category: "" }), choices).category).toEqual({ key: "categoryRequired" });
    expect(checkRecord(form({ category: "cat-archived" }), choices).category).toEqual({ key: "categoryRequired" });
  });

  it("wants an account, an amount and a day", () => {
    expect(checkRecord(form({ account: null, amount: null, day: null }), choices)).toEqual({
      account: { key: "accountRequired" },
      amount: { key: "amountRequired" },
      day: { key: "whenRequired" },
    });
  });

  it("books income, an expense, Modal masuk or Prive", () => {
    expect(recordKindOf("in", "cat-x")).toBe("income");
    expect(recordKindOf("out", "cat-x")).toBe("expense");
    expect(recordKindOf("in", CAPITAL)).toBe("capitalIn");
    expect(recordKindOf("out", CAPITAL)).toBe("capitalOut");
  });
});

describe("checkCategoryName", () => {
  it("wants a name of at most 60 letters", () => {
    expect(checkCategoryName("Internet")).toBeUndefined();
    expect(checkCategoryName("  ")).toEqual({ key: "categoryNameRequired" });
    expect(checkCategoryName("x".repeat(61))?.key).toBe("nameTooLong");
  });
});

describe("reversible", () => {
  const row = { reversalOfId: "", reversedById: "" };
  it("cancels hand-booked rows and transfers once, never a cancellation @FIN-24", () => {
    expect(reversible({ ...row, kind: EntryKind.EXPENSE })).toBe(true);
    expect(reversible({ ...row, kind: EntryKind.INCOME })).toBe(true);
    expect(reversible({ ...row, kind: EntryKind.CAPITAL })).toBe(true);
    expect(reversible({ ...row, kind: EntryKind.TRANSFER })).toBe(true);
    expect(reversible({ ...row, kind: EntryKind.TRANSFER_FEE })).toBe(true);
    expect(reversible({ ...row, kind: EntryKind.SALE })).toBe(false);
    expect(reversible({ ...row, kind: EntryKind.ADJUSTMENT })).toBe(false);
    expect(reversible({ ...row, kind: EntryKind.EXPENSE, reversedById: "r" })).toBe(false);
    expect(reversible({ ...row, kind: EntryKind.EXPENSE, reversalOfId: "o" })).toBe(false);
  });
});

describe("checkAccount", () => {
  const base = {
    type: "bank" as const,
    name: "BCA",
    provider: "",
    number: "0123",
    holder: "",
    opening: null,
    openingDay: { year: 2026, month: 1, day: 1 },
    note: "",
  };
  it("wants a name of at most 60 letters and no negative opening balance", () => {
    expect(checkAccount(base)).toEqual({});
    expect(checkAccount({ ...base, name: "  " }).name).toEqual({ key: "nameRequired" });
    expect(checkAccount({ ...base, name: "x".repeat(61) }).name?.key).toBe("nameTooLong");
    expect(checkAccount({ ...base, opening: -1 }).opening).toEqual({ key: "openingInvalid" });
  });

  it("wants a number for a bank account or wallet, not for cash", () => {
    expect(checkAccount({ ...base, number: " " }).number).toEqual({ key: "numberRequired" });
    expect(checkAccount({ ...base, type: "wallet", number: "" }).number).toEqual({ key: "numberRequired" });
    expect(checkAccount({ ...base, type: "cash", number: "" })).toEqual({});
  });
});

describe("account figures", () => {
  it("takes the month's money in and out from the server's sums, not the rows it was sent @FIN-47", () => {
    // A busy till: 1200 movements this month, the response carries one row
    // (the page) and the sums over all 1200.
    const res = create(ListAccountEntriesResponseSchema, {
      entries: [create(AccountEntrySchema, { amount: 400n })],
      total: 1200,
      sumIn: 2_628_000n,
      sumOut: 1_000_000n,
    });
    expect(monthFlows(res)).toEqual({ monthIn: 2_628_000n, monthOut: 1_000_000n });
    // A quiet month: nothing moved.
    expect(monthFlows(create(ListAccountEntriesResponseSchema, {}))).toEqual({ monthIn: 0n, monthOut: 0n });
  });

  it("is due for a check after 7 days for cash, 30 for a bank", () => {
    const day = 86_400;
    const now = 100 * day;
    const cash = { type: AccountType.CASH, active: true, reconciledAt: BigInt(now - 8 * day), createdAt: 0n };
    expect(reconcileDue(cash, 0n, now)).toBe(true);
    expect(reconcileDue({ ...cash, reconciledAt: BigInt(now - 6 * day) }, 0n, now)).toBe(false);
    expect(reconcileDue({ ...cash, type: AccountType.BANK }, 0n, now)).toBe(false);
    expect(reconcileDue({ ...cash, active: false }, 0n, now)).toBe(false);
    // never checked: counted from the opening balance's day
    expect(reconcileDue({ ...cash, reconciledAt: 0n }, BigInt(now - 2 * day), now)).toBe(false);
  });
});
