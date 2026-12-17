import { dateNames, fromIsoDate, type Lang, type Ymd } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { TaxPeriod } from "@gen/finance_iface/v1/statement_pb";

// dayMonth is "15 Jan" (the kit's short month names).
export const dayMonth = (d: Ymd, lang: Lang) => `${d.day} ${dateNames[lang].months[d.month - 1]}`;

// One tax month's status (masa pajak), from what is owed and its pay-by day
// ("YYYY-MM-15" of the next month). Pure, unit-tested.
//   nil:  no tax for the month (no turnover, under the free turnover, or
//         before the start month);
//   paid: nothing left to pay (Lunas);
//   due:  still owed, today is on or before the pay-by day;
//   late: still owed after the pay-by day (Lewat tempo).
export type TaxMonthStatus = { kind: "nil" } | { kind: "paid" } | { kind: "due"; due: string } | { kind: "late"; due: string };

export type TaxMonth = Pick<TaxPeriod, "tax" | "outstanding" | "payDue">;

// taxStatus: today is the shop's local day "YYYY-MM-DD" (ISO days compare as
// text).
export function taxStatus(p: TaxMonth, today: string): TaxMonthStatus {
  if (p.tax <= 0n) return { kind: "nil" };
  if (p.outstanding <= 0n) return { kind: "paid" };
  return today <= p.payDue ? { kind: "due", due: p.payDue } : { kind: "late", due: p.payDue };
}

export type StatusTone = "success" | "neutral" | "warning" | "danger";

// statusWords is the badge of a status: its words ("Belum jatuh tempo (bayar
// paling lambat 15 Jan)") and its tone.
export function statusWords(s: TaxMonthStatus, t: TFunction, lang: Lang): { label: string; tone: StatusTone } {
  switch (s.kind) {
    case "nil":
      return { label: t("v2.tax.status.nil"), tone: "neutral" };
    case "paid":
      return { label: t("v2.tax.status.paid"), tone: "success" };
    case "due": {
      const d = fromIsoDate(s.due);
      return { label: t("v2.tax.status.due", { date: d ? dayMonth(d, lang) : s.due }), tone: "warning" };
    }
    case "late":
      return { label: t("v2.tax.status.late"), tone: "danger" };
  }
}

// ----- the forms -----

// FieldError is a text key under v2.tax.err.* with its values.
export interface FieldError {
  key: string;
  vars?: Record<string, string | number>;
}

// parseRate reads a percentage typed by hand ("0,5", "0.5", "1") as basis
// points (50); null when it is not a rate above 0 and at most 100%.
export function parseRate(text: string): number | null {
  const n = Number(text.trim().replace("%", "").replace(",", "."));
  if (!text.trim() || !Number.isFinite(n) || n <= 0 || n > 100) return null;
  return Math.round(n * 100);
}

// rateInput is basis points as the rate field shows them: 50 -> "0,5" (id).
export function rateInput(bp: number, lang: Lang): string {
  const text = String(bp / 100);
  return lang === "id" ? text.replace(".", ",") : text;
}

export interface PayForm {
  account: string | null;
  amount: number | null;
  day: string | null;
}
export type PayErrors = Partial<Record<"account" | "amount" | "day", FieldError>>;

// checkPay: an account, an amount above 0 and at most what is still owed,
// and a day.
export function checkPay(form: PayForm, outstanding: number): PayErrors {
  const errors: PayErrors = {};
  if (!form.account) errors.account = { key: "accountRequired" };
  if (form.amount === null || form.amount <= 0) errors.amount = { key: "amountRequired" };
  else if (form.amount > outstanding) errors.amount = { key: "overpaid", vars: { max: outstanding } };
  if (!form.day) errors.day = { key: "dayRequired" };
  return errors;
}

export const hasErrors = (e: object) => Object.values(e).some(Boolean);
