import { PaymentSource, SalePaymentStatus, SaleStatus } from "@gen/pos_iface/v1/sale_pb";

import { CUSTOM, type DayRange, localWindow, type UnixWindow } from "../../../lib/period";

// Pesanan: the list's quick chips and periods, how a sale's payment and
// items are worded, the refund window, the receipt text sent on WhatsApp.
// Pure functions over plain values, unit-tested.

// ----- quick chips -----

export const QUICKS = ["all", "done", "unpaid", "refunded", "voided"] as const;
export type Quick = (typeof QUICKS)[number];

// requestOfQuick: the ListSales / GetSalesSummary filter of a chip. "Belum
// lunas" is every credit sale still owed (overdue ones too), as the server's
// UNPAID filter defines it.
export function requestOfQuick(q: Quick): { status: SaleStatus; paymentStatus: SalePaymentStatus } {
  switch (q) {
    case "done":
      return { status: SaleStatus.COMPLETED, paymentStatus: SalePaymentStatus.UNSPECIFIED };
    case "unpaid":
      return { status: SaleStatus.UNSPECIFIED, paymentStatus: SalePaymentStatus.UNPAID };
    case "refunded":
      return { status: SaleStatus.REFUNDED, paymentStatus: SalePaymentStatus.UNSPECIFIED };
    case "voided":
      return { status: SaleStatus.VOIDED, paymentStatus: SalePaymentStatus.UNSPECIFIED };
    default:
      return { status: SaleStatus.UNSPECIFIED, paymentStatus: SalePaymentStatus.UNSPECIFIED };
  }
}

// ----- periods -----

export const PERIODS = ["today", "yesterday", "week", "month", "thisMonth", "all"] as const;
export type Period = (typeof PERIODS)[number];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const sec = (d: Date) => Math.floor(d.getTime() / 1000);

// periodWindow: [from, to) in unix seconds (0 = open), local days.
export function periodWindow(p: Period, now: Date = new Date()): { fromUnix: bigint; toUnix: bigint } {
  const today = startOfDay(now);
  const day = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  switch (p) {
    case "today":
      return { fromUnix: BigInt(sec(today)), toUnix: BigInt(sec(day(1))) };
    case "yesterday":
      return { fromUnix: BigInt(sec(day(-1))), toUnix: BigInt(sec(today)) };
    case "week":
      return { fromUnix: BigInt(sec(day(-6))), toUnix: BigInt(sec(day(1))) };
    case "month":
      return { fromUnix: BigInt(sec(day(-29))), toUnix: BigInt(sec(day(1))) };
    case "thisMonth":
      return { fromUnix: BigInt(sec(new Date(today.getFullYear(), today.getMonth(), 1))), toUnix: BigInt(sec(day(1))) };
    default:
      return { fromUnix: 0n, toUnix: 0n };
  }
}

// PeriodSel is the period on: a quick choice or a range of the user's own.
export type PeriodSel = Period | typeof CUSTOM;

export const isPeriodSel = (v: string | null): v is PeriodSel => v === CUSTOM || (!!v && (PERIODS as readonly string[]).includes(v));

// windowOf: the [from, to) a period covers; a custom range without its days
// (a hand-edited URL) covers everything rather than nothing.
export function windowOf(p: PeriodSel, range: DayRange | null, now: Date = new Date()): UnixWindow {
  if (p === CUSTOM) return range ? localWindow(range) : periodWindow("all");
  return periodWindow(p, now);
}

// quickWindow: the window a chip lists and counts under. "Belum lunas" is
// every sale still owed whenever it was made: a customer's debt from last
// month must not read 0 because the list opens on today (same rule as
// Restok's "Perlu tindakan").
export function quickWindow(q: Quick, p: PeriodSel, range: DayRange | null, now?: Date): UnixWindow {
  return q === "unpaid" ? periodWindow("all") : windowOf(p, range, now);
}

// ----- status, payment, items -----

export type StatusKey = "done" | "refunded" | "voided" | "draft" | "unpaid" | "overdue";

// statusKey: what the badge says. A completed credit sale still owed reads
// Belum lunas / Lewat tempo instead of Selesai.
export function statusKey(s: { status: SaleStatus; paymentStatus: SalePaymentStatus }): StatusKey {
  if (s.status === SaleStatus.REFUNDED) return "refunded";
  if (s.status === SaleStatus.VOIDED) return "voided";
  if (s.status === SaleStatus.DRAFT) return "draft";
  if (s.paymentStatus === SalePaymentStatus.OVERDUE) return "overdue";
  if (s.paymentStatus === SalePaymentStatus.UNPAID) return "unpaid";
  return "done";
}

const TONES: Record<StatusKey, "passed" | "warning" | "failed" | "pending"> = {
  done: "passed",
  unpaid: "warning",
  overdue: "failed",
  refunded: "failed",
  voided: "pending",
  draft: "pending",
};
export const statusTone = (k: StatusKey) => TONES[k];

export type PayKey = "cash" | "nonCash" | "split" | "credit" | "none";

export function payKey(s: { isCredit: boolean; paymentSource: PaymentSource }): PayKey {
  if (s.isCredit) return "credit";
  if (s.paymentSource === PaymentSource.CASH) return "cash";
  if (s.paymentSource === PaymentSource.NON_CASH) return "nonCash";
  // Bagi bayar (restaurant, card R3): paid in parts, see Sale.tenders.
  if (s.paymentSource === PaymentSource.SPLIT) return "split";
  return "none";
}

export interface ItemLike {
  productName: string;
  qty: number;
  unitName: string;
}

// itemsText: one item with its quantity ("Amlodipine 5 mg ×20 strip"), else
// the first two names and "+n".
export function itemsText(items: readonly ItemLike[]): string {
  if (items.length === 0) return "—";
  if (items.length === 1) {
    const it = items[0]!;
    return it.qty > 1 ? `${it.productName} ×${it.qty} ${it.unitName}`.trim() : it.productName;
  }
  const names = items
    .slice(0, 2)
    .map((i) => i.productName)
    .join(", ");
  return items.length > 2 ? `${names} +${items.length - 2}` : names;
}

export const itemCount = (items: readonly { qty: number }[]) => items.reduce((n, i) => n + i.qty, 0);

// ----- refund -----

// canRefund: a completed sale within the shop's refund window
// (Settings ▸ Umum, days; 0 = no limit). The server checks it again.
export function canRefund(s: { status: SaleStatus; completedAt: bigint }, windowDays: number | undefined, now: Date = new Date()): boolean {
  if (s.status !== SaleStatus.COMPLETED || windowDays === undefined) return false;
  if (windowDays === 0) return true;
  return now.getTime() / 1000 - Number(s.completedAt) <= windowDays * 86_400;
}

// ----- WhatsApp receipt -----

// waPhone turns a shop-written phone ("0812-3345 7781", "+62 812...") into
// the digits wa.me wants (62...); "" when it is not a phone.
export function waPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length < 8) return "";
  if (d.startsWith("62")) return d;
  if (d.startsWith("0")) return `62${d.slice(1)}`;
  if (d.startsWith("8")) return `62${d}`;
  return d;
}

export interface ReceiptLine {
  name: string;
  qty: number;
  unit: string;
  total: string;
}

export interface ReceiptText {
  shop: string;
  no: string;
  when: string;
  lines: readonly ReceiptLine[];
  totalLabel: string;
  total: string;
  extra: readonly { label: string; value: string }[];
  thanks: string;
}

// receiptText: the receipt as plain text for a WhatsApp message.
export function receiptText(r: ReceiptText): string {
  const out = [`*${r.shop}*`, `${r.no} · ${r.when}`, ""];
  for (const l of r.lines) out.push(l.name, `  ${[l.qty, l.unit].join(" ").trim()} = ${l.total}`);
  out.push("", `*${r.totalLabel}: ${r.total}*`);
  for (const e of r.extra) out.push(`${e.label}: ${e.value}`);
  out.push("", r.thanks);
  return out.join("\n");
}

export const waLink = (phone: string, text: string) => `https://wa.me/${waPhone(phone)}?text=${encodeURIComponent(text)}`;

// ----- CSV -----

export interface CsvSale {
  saleNo: string;
  at: bigint; // unix
  cashier: string;
  customer: string;
  items: string;
  pay: string;
  status: string;
  total: bigint;
  outstanding: bigint;
}

function field(value: string | number): string {
  if (typeof value === "number") return String(value);
  // a leading = + - @ would run as a formula in a spreadsheet
  const text = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const stamp = (sec: bigint) => {
  if (!sec) return "";
  const d = new Date(Number(sec) * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// salesCsv: the order list's "Ekspor CSV", one row per sale.
export function salesCsv(rows: readonly CsvSale[], headers: readonly string[]): string {
  const lines = [headers.map(field).join(",")];
  for (const s of rows) {
    lines.push(
      [s.saleNo, stamp(s.at), s.cashier, s.customer, s.items, s.pay, s.status, Number(s.total), Number(s.outstanding)].map(field).join(","),
    );
  }
  return lines.join("\r\n");
}
