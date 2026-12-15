import type { Ymd } from "@wargasipil/san-ui-kit";

// The money forms' own checks: "Pindahkan uang" between two accounts,
// "Catat transaksi" (other income, an expense, or the owner's own money in
// or out), a finance category's name and the account form. Their answers
// show next to each field; the server checks the same again and its answers
// land on the same fields. Pure functions, unit-tested.

// FieldError is a text key under v2.cashBank.err.* with its values.
export interface FieldError {
  key: string;
  vars?: Record<string, string | number>;
}

// ----- Pindahkan uang -----

export interface TransferForm {
  from: string | null;
  to: string | null;
  amount: number | null;
  // fee is the bank's transfer fee, taken from the source (optional).
  fee: number | null;
  when: Date | null;
  note: string;
}
export type TransferErrors = Partial<Record<"from" | "to" | "amount" | "fee" | "when", FieldError>>;

// checkTransfer: both accounts chosen and different, an amount above 0, a
// fee not below 0, and a date. A balance may go below zero (Keuangan allows
// it and shows it red), so the amount is not held to the source's balance.
export function checkTransfer(form: TransferForm): TransferErrors {
  const errors: TransferErrors = {};
  if (!form.from) errors.from = { key: "fromRequired" };
  if (!form.to) errors.to = { key: "toRequired" };
  else if (form.from === form.to) errors.to = { key: "sameAccount" };
  if (form.amount === null || form.amount <= 0) errors.amount = { key: "amountRequired" };
  if (form.fee !== null && form.fee < 0) errors.fee = { key: "feeInvalid" };
  if (!form.when) errors.when = { key: "whenRequired" };
  return errors;
}

// balancesAfter shows both balances once the money has moved (the fee comes
// off the source too); null for an account not chosen yet.
export function balancesAfter(form: TransferForm, balance: (id: string) => number): { from: number | null; to: number | null } {
  const amount = form.amount ?? 0;
  return {
    from: form.from ? balance(form.from) - amount - Math.max(form.fee ?? 0, 0) : null,
    to: form.to && form.to !== form.from ? balance(form.to) + amount : null,
  };
}

// ----- Catat transaksi -----

export type Direction = "in" | "out";

// CAPITAL is the category value of the owner's own money: "Modal masuk" for
// money in (RecordCapital IN), "Prive" for money out (RecordCapital OUT).
// Every other value is a finance category's id (RecordIncome for money in,
// RecordExpense for money out).
export const CAPITAL = "capital";

export type RecordKind = "income" | "expense" | "capitalIn" | "capitalOut";

// recordKindOf is the write a Catat transaksi form makes.
export function recordKindOf(direction: Direction, category: string): RecordKind {
  if (category === CAPITAL) return direction === "in" ? "capitalIn" : "capitalOut";
  return direction === "in" ? "income" : "expense";
}

export interface RecordForm {
  direction: Direction;
  account: string | null;
  amount: number | null;
  // category is a category id of the direction's list, or CAPITAL; "" =
  // not chosen yet.
  category: string;
  day: Ymd | null;
  note: string;
}
export type RecordErrors = Partial<Record<"account" | "amount" | "category" | "day", FieldError>>;

// checkRecord: an account, an amount above 0, a category (one of `choices`,
// the active categories of the direction's list, or the owner's own money)
// and a day.
export function checkRecord(form: RecordForm, choices: readonly string[]): RecordErrors {
  const errors: RecordErrors = {};
  if (!form.account) errors.account = { key: "accountRequired" };
  if (form.amount === null || form.amount <= 0) errors.amount = { key: "amountRequired" };
  if (form.category !== CAPITAL && !choices.includes(form.category)) errors.category = { key: "categoryRequired" };
  if (!form.day) errors.day = { key: "whenRequired" };
  return errors;
}

// ----- Kategori transaksi -----

export const CATEGORY_NAME_MAX = 60;

// checkCategoryName: a name, at most 60 letters.
export function checkCategoryName(name: string): FieldError | undefined {
  const n = name.trim();
  if (!n) return { key: "categoryNameRequired" };
  if ([...n].length > CATEGORY_NAME_MAX) return { key: "nameTooLong", vars: { max: CATEGORY_NAME_MAX } };
  return undefined;
}

// ----- Tambah / ubah akun -----

export interface AccountForm {
  type: "cash" | "bank" | "wallet";
  name: string;
  provider: string;
  number: string;
  holder: string;
  opening: number | null;
  openingDay: Ymd | null;
  note: string;
}
export type AccountErrors = Partial<Record<"type" | "name" | "number" | "opening" | "openingDay" | "note", FieldError>>;

export const NAME_MAX = 60;

// checkAccount: a name (at most 60 letters), a number for a bank account or
// wallet (the server requires it), an opening balance not below 0 and its
// date.
export function checkAccount(form: AccountForm): AccountErrors {
  const errors: AccountErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = { key: "nameRequired" };
  else if ([...name].length > NAME_MAX) errors.name = { key: "nameTooLong", vars: { max: NAME_MAX } };
  if (form.type !== "cash" && !form.number.trim()) errors.number = { key: "numberRequired" };
  if (form.opening !== null && form.opening < 0) errors.opening = { key: "openingInvalid" };
  if (!form.openingDay) errors.openingDay = { key: "whenRequired" };
  return errors;
}

export const hasErrors = (e: object) => Object.values(e).some(Boolean);
