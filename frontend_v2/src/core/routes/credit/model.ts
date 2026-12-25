import type { Ymd } from "@wargasipil/san-ui-kit";

import { SalePaymentStatus } from "@gen/pos_iface/v1/sale_pb";

import { daysFrom } from "../cashBank/time";

// Credit sales ("Tempo / Belum lunas"): the checks and words the POS Tempo
// option, the order page's "Terima pembayaran" and the customer page's
// Piutang tab share. Pure functions over plain values, unit-tested; the
// server checks the same again and its answers land on the same fields.

// FieldError is a text key under v2.credit.err.* with its values.
export interface FieldError {
  key: string;
  vars?: Record<string, string | number>;
}

const pad = (n: number) => String(n).padStart(2, "0");

// isoOf is a day as the server's "YYYY-MM-DD".
export const isoOf = (d: Ymd) => `${d.year}-${pad(d.month)}-${pad(d.day)}`;

// ymdOfIso reads "YYYY-MM-DD"; null for "" or anything else.
export function ymdOfIso(iso: string): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) } : null;
}

export const addDays = (d: Ymd, n: number): Ymd => {
  const x = new Date(d.year, d.month - 1, d.day + n);
  return { year: x.getFullYear(), month: x.getMonth() + 1, day: x.getDate() };
};

// ----- Tempo at the till -----

// DEFAULT_DUE_DAYS is how far out a new credit sale's due date starts.
export const DEFAULT_DUE_DAYS = 30;

export interface CreditCheckoutForm {
  // customerId of the sale ("" = none yet: a credit sale needs one).
  customerId: string;
  dueDate: Ymd | null;
  // downPayment taken now (optional); the rest is owed.
  downPayment: number | null;
  total: number;
  // hasItems: the cart has lines. An empty cart (Tempo picked before the
  // first scan, or every line removed) has no total yet: nothing to check.
  hasItems: boolean;
  // cash: the down payment is paid in cash, so paid must cover it.
  cash: boolean;
  paid: number | null;
}
// total: a cart of Rp 0 (free lines, the whole cart discounted away) owes
// nothing, so it cannot be Tempo; the server refuses it too
// (sale.credit_total_zero).
export type CreditCheckoutErrors = Partial<Record<"customer" | "dueDate" | "downPayment" | "paid" | "total", FieldError>>;

// checkCreditCheckout: a customer, a due date from today on, a down payment
// from 0 (empty or 0 = none, always fine) up to (not including) the total,
// and cash that covers the down payment. Card TP1: the down payment is never
// faulted while the cart is empty or Rp 0 ("Uang muka harus kurang dari
// total" showed for a down payment of 0 when Tempo was picked before the
// first scan); only a real down payment of the total or more is.
export function checkCreditCheckout(f: CreditCheckoutForm, today: Ymd): CreditCheckoutErrors {
  const e: CreditCheckoutErrors = {};
  if (!f.customerId) e.customer = { key: "customerRequired" };
  if (!f.dueDate) e.dueDate = { key: "dueDateRequired" };
  else if (daysFrom(today, f.dueDate) < 0) e.dueDate = { key: "dueDatePast" };
  const down = f.downPayment ?? 0;
  if (down < 0) e.downPayment = { key: "downPaymentNegative" };
  if (!f.hasItems || down < 0) return e;
  if (f.total <= 0) e.total = { key: "totalZero" };
  else if (down > 0 && down >= f.total) e.downPayment = { key: "downPaymentTooHigh", vars: { total: f.total, down } };
  else if (f.cash && down > 0 && (f.paid ?? 0) < down) e.paid = { key: "paidBelowDown", vars: { down } };
  return e;
}

// creditOwed is what stays owed after the down payment.
export const creditOwed = (f: Pick<CreditCheckoutForm, "total" | "downPayment">) => Math.max(0, f.total - (f.downPayment ?? 0));

// creditRequest is the credit part of CompleteSale for a checked form.
export function creditRequest(f: CreditCheckoutForm): { isCredit: true; dueDate: string; downPayment: bigint } {
  return { isCredit: true, dueDate: f.dueDate ? isoOf(f.dueDate) : "", downPayment: BigInt(Math.max(0, f.downPayment ?? 0)) };
}

// ----- Lunas / Belum lunas / Lewat tempo -----

export type PaymentTone = "good" | "warning" | "danger";

export interface PaymentStatusView {
  key: "paid" | "unpaid" | "overdue";
  tone: PaymentTone;
  // days: for unpaid, days until the due date (0 = due today); for overdue,
  // days past it.
  days: number;
  due: Ymd | null;
}

// paymentStatusView words a completed sale's payment status (null for a sale
// that is not completed: the order status says it).
export function paymentStatusView(status: SalePaymentStatus, dueIso: string, today: Ymd): PaymentStatusView | null {
  const due = ymdOfIso(dueIso);
  switch (status) {
    case SalePaymentStatus.PAID:
      return { key: "paid", tone: "good", days: 0, due };
    case SalePaymentStatus.UNPAID:
      return { key: "unpaid", tone: "warning", days: due ? daysFrom(today, due) : 0, due };
    case SalePaymentStatus.OVERDUE:
      return { key: "overdue", tone: "danger", days: due ? daysFrom(due, today) : 0, due };
    default:
      return null;
  }
}

// ----- Terima pembayaran -----

export interface ReceiveForm {
  amount: number | null;
  day: Ymd | null;
  account: string | null;
  note: string;
}
export type ReceiveErrors = Partial<Record<"amount" | "day" | "account", FieldError>>;

export interface ReceiveContext {
  outstanding: number;
  // saleDay is the day the sale completed: a payment is never dated before it.
  saleDay: Ymd | null;
  today: Ymd;
  // needAccount: the shop has money accounts, so one must be picked.
  needAccount: boolean;
}

// receiveDefaults starts the form on the whole amount owed, today.
export const receiveDefaults = (outstanding: number, today: Ymd): ReceiveForm => ({
  amount: Math.max(0, outstanding),
  day: today,
  account: null,
  note: "",
});

// checkReceivePayment: an amount from 1 up to what is owed, a day from the
// sale's day up to today, and an account while the shop has any.
export function checkReceivePayment(f: ReceiveForm, c: ReceiveContext): ReceiveErrors {
  const e: ReceiveErrors = {};
  if (f.amount === null || f.amount <= 0) e.amount = { key: "amountRequired" };
  else if (f.amount > c.outstanding) e.amount = { key: "amountOver", vars: { owed: c.outstanding } };
  if (!f.day) e.day = { key: "dayRequired" };
  else if (daysFrom(c.today, f.day) > 0) e.day = { key: "dayFuture" };
  else if (c.saleDay && daysFrom(c.saleDay, f.day) < 0) e.day = { key: "dayBeforeSale" };
  if (c.needAccount && !f.account) e.account = { key: "accountRequired" };
  return e;
}

// ----- Piutang aging -----

export interface AgingBucketLike {
  fromDays: number;
  toDays: number;
  amount: bigint;
  saleCount: bigint;
}

export interface AgingRow {
  id: string;
  // key under v2.credit.aging.*: "range" (from-to days) or "over" (> from-1).
  key: "range" | "over";
  vars: { from: number; to: number };
  amount: number;
  count: number;
  // share of the total owed, 0..1 (0 when nothing is owed).
  share: number;
}

// agingRows turns GetReceivablesSummary's buckets into the tab's rows.
export function agingRows(buckets: readonly AgingBucketLike[]): AgingRow[] {
  const total = buckets.reduce((s, b) => s + Number(b.amount), 0);
  return buckets.map((b) => ({
    id: `${b.fromDays}-${b.toDays}`,
    key: b.toDays === 0 ? "over" : "range",
    vars: { from: b.toDays === 0 ? b.fromDays - 1 : b.fromDays, to: b.toDays },
    amount: Number(b.amount),
    count: Number(b.saleCount),
    share: total > 0 ? Number(b.amount) / total : 0,
  }));
}
