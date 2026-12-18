// THE ANALYTICS REPORT'S STORY DATA — a fake shop's sales and stock, generated deterministically from the story
// catalogue, and the server's metric rules applied to it, so the report's stories behave like the real thing:
//
//   one ledger         every sale and sale line over ~14 months, from RETAIL_CATALOG's prices and costs; the Sales
//                      metric reads the sales (revenue fee-inclusive, after the cart discount), Product sales reads
//                      the lines (fee-exclusive) — each adds up to its own headline, as on the server
//   refunds            a few sales refunded a day or three later: Refunds counts them on the REFUND's day, where Sales
//                      and Product sales take the sale back (a past day never changes), as on the server
//   positions          Ready stock is a figure at the close of a day, never a sum: a bucket reads its last day (or the
//                      range's, if earlier), never later than today, and a bucket starting after today is zero
//   accounts           the shop's money, three accounts: each sale into the cash box or QRIS, each refund back out,
//                      a weekly deposit to the bank, supplier payments, the owner's capital, a reconcile now and then;
//                      a row's opening is its balance at the start of its first day, its closing opening + in − out
//   search             the metric owning the sorted field decides which rows exist (keys with figures in the range);
//                      ranked by that field, key DESC breaks a tie; limit + 1, so has_next and no total
//   data               every asked key comes back for every asked metric: zeros, never missing
//
// Pure TS (no MSW): screens/scenarios/analytics.tsx turns it into Connect handlers.

import { AccountType } from "../../gen/finance_iface/v1/finance_pb";
import type { TableGroup, TimeGroup } from "../../lib/analytics/catalogue";
import { isTimeGroup } from "../../lib/analytics/catalogue";
import { addDays, bucketOfDay, timeSpine } from "../../lib/analytics/period";
import { formatDateOnly } from "../../lib/dateRange";
import { RETAIL_CATALOG } from "./fixtures";

export type Body = Record<string, number>;

/**
 * A deterministic UUID for a fixture row. The report's link carries a filter's id (`?customer=<id>`), and url.ts reads
 * only a UUID there (a real id always is one) — a slug like "cust-01" would be dropped on the way through the URL, so
 * a story's filter pickers would show a pick and silently filter nothing.
 */
function fixtureUuid(kind: number, n: number): string {
  return `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

export const REPORT_CASHIERS = [
  { id: fixtureUuid(1, 1), name: "Budi Santoso", email: "owner@toko.test" },
  { id: fixtureUuid(1, 2), name: "Dewi Lestari", email: "kasir@toko.test" },
  { id: fixtureUuid(1, 3), name: "Rudi Hartono", email: "kasir2@toko.test" },
];

export const REPORT_CUSTOMERS = [
  { id: fixtureUuid(2, 1), name: "Ibu Sri Wahyuni" },
  { id: fixtureUuid(2, 2), name: "Pak Joko Susilo" },
  { id: fixtureUuid(2, 3), name: "Warung Bu Tini" },
  { id: fixtureUuid(2, 4), name: "Ibu Ratna Sari" },
  { id: fixtureUuid(2, 5), name: "Kantin SD Harapan" },
];

/** The products the shop sells (the active shelf, minus a few that never move), each under a UUID (see fixtureUuid). */
export const REPORT_PRODUCTS = RETAIL_CATALOG.filter((p) => p.active)
  .slice(0, 22)
  .map((p, i) => ({ ...p, id: fixtureUuid(3, i + 1) }));

/** The shop's money: a cash box, a bank account and a QRIS wallet (Keuangan's account types). */
export const REPORT_ACCOUNTS = [
  { id: fixtureUuid(4, 1), name: "Kas Toko", type: AccountType.CASH },
  { id: fixtureUuid(4, 2), name: "BCA Operasional", type: AccountType.BANK },
  { id: fixtureUuid(4, 3), name: "QRIS Toko", type: AccountType.EWALLET },
];
const [KAS, BANK, QRIS] = REPORT_ACCOUNTS.map((a) => a.id) as [string, string, string];

/** One Keuangan ledger entry: signed (+ in, − out), on the local day the money moved. */
export interface Entry {
  day: string;
  accountId: string;
  kind: "OPENING_BALANCE" | "SALE" | "SALE_REFUND" | "SUPPLIER_PAYMENT" | "TRANSFER" | "CAPITAL" | "ADJUSTMENT";
  amount: number;
}

/** How far back the ledger reaches: past a year, so Yearly and a "Last 1 year" range have two buckets. */
const LEDGER_DAYS = 430;

export interface Sale {
  day: string;
  id: string;
  userId: string;
  /** "" = a walk-in sale. */
  customerId: string;
  revenue: number;
  cogs: number;
  serviceFee: number;
  discount: number;
}

export interface Line {
  day: string;
  saleId: string;
  productId: string;
  userId: string;
  qty: number;
  revenue: number;
  cogs: number;
}

/** A refunded sale: booked on the REFUND's day, where Sales and Product sales also take the sale back. */
export interface Refund {
  day: string;
  sale: Sale;
  lines: Line[];
  /** The goods went back to stock (else a money-only refund). */
  restocked: boolean;
}

export interface Ledger {
  sales: Sale[];
  lines: Line[];
  refunds: Refund[];
  /** The Keuangan ledger the sales and refunds post into, beside the money moved by hand. */
  entries: Entry[];
  /** No stock at all: a fresh install. */
  noStock: boolean;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const pick = (seed: string, n: number) => hash(seed) % n;

export function today(): string {
  return formatDateOnly(new Date());
}

/**
 * A shop's history: a handful of sales a day, busier on weekends, each one to three lines. About one sale in 25 is
 * refunded one to three days later (never after today), two in three of them with the goods back to stock.
 */
export function buildLedger(opts: { empty?: boolean } = {}): Ledger {
  if (opts.empty) return { sales: [], lines: [], refunds: [], entries: [], noStock: true };

  const sales: Sale[] = [];
  const lines: Line[] = [];
  const refunds: Refund[] = [];
  const entries: Entry[] = [];
  const end = today();

  // The accounts were opened the day before the history starts.
  const opened = addDays(end, -LEDGER_DAYS);
  entries.push(
    { day: opened, accountId: KAS, kind: "OPENING_BALANCE", amount: 2_000_000 },
    { day: opened, accountId: BANK, kind: "OPENING_BALANCE", amount: 15_000_000 },
    { day: opened, accountId: QRIS, kind: "OPENING_BALANCE", amount: 0 },
  );
  /** A sale's takings account: one in three paid by QRIS, the rest cash. */
  const takings = (saleId: string) => (pick(`a${saleId}`, 3) === 0 ? QRIS : KAS);

  for (let d = 0; d < LEDGER_DAYS; d++) {
    const day = addDays(end, -d);
    const weekend = [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
    const count = 3 + pick(`n${day}`, 6) + (weekend ? 4 : 0);

    for (let i = 0; i < count; i++) {
      const id = `${day}#${i}`;
      const userId = REPORT_CASHIERS[pick(`u${id}`, REPORT_CASHIERS.length)]!.id;
      const customerId = pick(`c${id}`, 3) === 0 ? REPORT_CUSTOMERS[pick(`k${id}`, REPORT_CUSTOMERS.length)]!.id : "";
      let revenue = 0;
      let cogs = 0;
      const saleLines: Line[] = [];

      const n = 1 + pick(`l${id}`, 3);
      for (let j = 0; j < n; j++) {
        const p = REPORT_PRODUCTS[pick(`p${id}${j}`, REPORT_PRODUCTS.length)]!;
        const qty = 1 + pick(`q${id}${j}`, 4);
        const line = { revenue: Number(p.unitPrice) * qty, cogs: Number(p.referenceCost) * qty };
        saleLines.push({ day, saleId: id, productId: p.id, userId, qty, ...line });
        revenue += line.revenue;
        cogs += line.cogs;
      }
      lines.push(...saleLines);

      const discount = pick(`d${id}`, 5) === 0 ? 1_000 : 0;
      const serviceFee = pick(`f${id}`, 8) === 0 ? 2_000 : 0;
      const sale = { day, id, userId, customerId, revenue: revenue - discount + serviceFee, cogs, serviceFee, discount };
      sales.push(sale);
      entries.push({ day, accountId: takings(id), kind: "SALE", amount: sale.revenue });

      const refundDay = addDays(day, 1 + pick(`rd${id}`, 3));
      if (pick(`r${id}`, 25) === 0 && refundDay <= end) {
        refunds.push({ day: refundDay, sale, lines: saleLines, restocked: pick(`rs${id}`, 3) !== 0 });
        entries.push({ day: refundDay, accountId: takings(id), kind: "SALE_REFUND", amount: -sale.revenue });
      }
    }

    // Money moved by hand: the week's cash to the bank, suppliers paid from it, the owner's capital, a recount.
    if (d % 7 === 3) {
      const amount = 600_000 + pick(`t${day}`, 5) * 100_000;
      entries.push(
        { day, accountId: KAS, kind: "TRANSFER", amount: -amount },
        { day, accountId: BANK, kind: "TRANSFER", amount },
      );
    }
    if (d % 10 === 5) entries.push({ day, accountId: BANK, kind: "SUPPLIER_PAYMENT", amount: -(700_000 + pick(`s${day}`, 9) * 50_000) });
    if (d % 30 === 12) entries.push({ day, accountId: BANK, kind: "CAPITAL", amount: -1_000_000 });
    if (d % 45 === 20) entries.push({ day, accountId: KAS, kind: "CAPITAL", amount: 500_000 });
    if (d % 14 === 9) {
      const diff = [-2_000, 1_000, -500][pick(`j${day}`, 3)]!;
      entries.push({ day, accountId: KAS, kind: "ADJUSTMENT", amount: diff });
    }
  }

  return { sales, lines, refunds, entries, noStock: false };
}

// ── the request ─────────────────────────────────────────────────────────────────────────────────

export interface Query {
  from: string;
  to: string;
  product?: string;
  user?: string;
  customer?: string;
  /** The account filter: one or several accounts (unset = every account). */
  accounts?: string[];
}

const inRange = (day: string, q: Query) => day >= q.from && day <= q.to;

// ── bodies ──────────────────────────────────────────────────────────────────────────────────────

const ZERO_SALES: Body = { revenue: 0, cogs: 0, profit: 0, sales_count: 0, service_fee: 0, discount: 0, service_charge: 0 };
const ZERO_ITEMS: Body = { item_revenue: 0, cogs: 0, gross_profit: 0, qty_sold: 0 };
const ZERO_REFUNDS: Body = { refund_count: 0, refund_amount: 0, restocked_count: 0 };
const ZERO_STOCK: Body = { units: 0, value: 0, ongoing: 0, expiring_units: 0, expiring_value: 0 };
const ZERO_FINANCE: Body = {
  opening_balance: 0,
  money_in: 0,
  money_out: 0,
  closing_balance: 0,
  sales_in: 0,
  refunds_out: 0,
  supplier_payments_out: 0,
  transfers_in: 0,
  transfers_out: 0,
  capital_in: 0,
  capital_out: 0,
  adjustments_in: 0,
  adjustments_out: 0,
  opening_entries_in: 0,
  income_in: 0,
  income_out: 0,
  expenses_in: 0,
  expenses_out: 0,
};

export const ZERO: Record<string, Body> = {
  "metrics/sales": ZERO_SALES,
  "metrics/sales/items": ZERO_ITEMS,
  "metrics/sales/refunds": ZERO_REFUNDS,
  "metrics/stock/ready": ZERO_STOCK,
  "metrics/finance/accounts": ZERO_FINANCE,
};

/** A sale into a Sales body: sign 1 on its own day, -1 on its refund's day (the server takes it back there). */
function addSale(b: Body, s: Sale, sign: 1 | -1) {
  b.revenue! += sign * s.revenue;
  b.cogs! += sign * s.cogs;
  b.profit! += sign * (s.revenue - s.cogs);
  b.sales_count! += sign;
  b.service_fee! += sign * s.serviceFee;
  b.discount! += sign * s.discount;
}

function addLine(b: Body, l: Line, sign: 1 | -1) {
  b.item_revenue! += sign * l.revenue;
  b.cogs! += sign * l.cogs;
  b.gross_profit! += sign * (l.revenue - l.cogs);
  b.qty_sold! += sign * l.qty;
}

function addRefund(b: Body, r: Refund) {
  b.refund_count! += 1;
  b.refund_amount! += r.sale.revenue;
  b.restocked_count! += r.restocked ? 1 : 0;
}

/** Whether a sale passes the Sales / Refunds filters (its cashier, its customer). */
function saleMatches(s: Sale, q: Query): boolean {
  return !(q.user && s.userId !== q.user) && !(q.customer !== undefined && q.customer !== "" && s.customerId !== q.customer);
}

function lineMatches(l: Line, q: Query): boolean {
  return !(q.user && l.userId !== q.user) && !(q.product && l.productId !== q.product);
}

/** One product's stock at the close of `day`: today's on-hand, wobbling back through time. */
function stockOf(productId: string, day: string, ledger: Ledger): Body {
  const p = REPORT_PRODUCTS.find((x) => x.id === productId);
  if (!p || ledger.noStock) return { ...ZERO_STOCK };

  const daysBack = Math.round((Date.parse(`${today()}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
  const units = Math.max(0, Number(p.readyStock) + ((daysBack * 7 + pick(productId, 13)) % 25) - (daysBack === 0 ? 0 : 6));
  const cost = Number(p.referenceCost);
  const expiring = p.expiryDefaultMonths > 0 ? units % 6 : 0;

  return {
    units,
    value: units * cost,
    ongoing: daysBack < 5 ? Number(p.onOrderStock) : 0,
    expiring_units: expiring,
    expiring_value: expiring * cost,
  };
}

function stockAt(day: string, q: Query, ledger: Ledger): Body {
  const out = { ...ZERO_STOCK };
  for (const p of REPORT_PRODUCTS) {
    if (q.product && q.product !== p.id) continue;
    const b = stockOf(p.id, day, ledger);
    for (const k of Object.keys(out)) out[k]! += b[k]!;
  }
  return out;
}

/** A time bucket's last day. */
function lastDayOf(bucket: string, group: TimeGroup): string {
  if (group === "weekly") return addDays(bucket, 6);
  if (group === "monthly") {
    const [y, m] = bucket.split("-").map(Number);
    return formatDateOnly(new Date(y!, m!, 0));
  }
  if (group === "yearly") return `${bucket.slice(0, 4)}-12-31`;
  return bucket;
}

/** The day a position stands on for a bucket (or the range), or undefined when it starts after today. */
function positionDayOf(start: string, last: string, q: Query): string | undefined {
  const now = today();
  if (start > now) return undefined;
  const capped = [last, q.to, now].sort()[0]!;
  return capped;
}

/**
 * Accounts over the days first..last of the accounts in scope (all, or `only`): the balance at the start of `first`,
 * the movements by kind, and the closing. The ledger is never read past today, so a span reaching past it closes on
 * today's balance.
 */
function financeBody(ledger: Ledger, q: Query, first: string, last: string, only?: string): Body {
  const b = { ...ZERO_FINANCE };
  const now = today();
  for (const e of ledger.entries) {
    if (only !== undefined && e.accountId !== only) continue;
    if (q.accounts && q.accounts.length > 0 && !q.accounts.includes(e.accountId)) continue;
    if (e.day > now) continue;
    if (e.day < first) {
      b.opening_balance! += e.amount;
      continue;
    }
    if (e.day > last) continue;

    const moneyIn = Math.max(e.amount, 0);
    const moneyOut = Math.max(-e.amount, 0);
    b.money_in! += moneyIn;
    b.money_out! += moneyOut;
    if (e.kind === "SALE") b.sales_in! += e.amount;
    else if (e.kind === "SALE_REFUND") b.refunds_out! -= e.amount;
    else if (e.kind === "SUPPLIER_PAYMENT") b.supplier_payments_out! -= e.amount;
    else if (e.kind === "OPENING_BALANCE") b.opening_entries_in! += e.amount;
    else if (e.kind === "TRANSFER") {
      b.transfers_in! += moneyIn;
      b.transfers_out! += moneyOut;
    } else if (e.kind === "CAPITAL") {
      b.capital_in! += moneyIn;
      b.capital_out! += moneyOut;
    } else {
      b.adjustments_in! += moneyIn;
      b.adjustments_out! += moneyOut;
    }
  }
  b.closing_balance = b.opening_balance! + b.money_in! - b.money_out!;

  return b;
}

// ── the metric rules ────────────────────────────────────────────────────────────────────────────

/** Every key the metric has figures for under this group, with its body. */
export function metricRows(metricId: string, group: TableGroup, q: Query, ledger: Ledger): Map<string, Body> {
  const out = new Map<string, Body>();
  const bump = (key: string): Body => {
    let b = out.get(key);
    if (!b) out.set(key, (b = { ...ZERO[metricId]! }));
    return b;
  };

  if (metricId === "metrics/sales") {
    const keyOf = (day: string, s: Sale) =>
      isTimeGroup(group) ? bucketOfDay(day, group) : group === "user" ? s.userId : s.customerId;
    for (const s of ledger.sales) {
      if (inRange(s.day, q) && saleMatches(s, q)) addSale(bump(keyOf(s.day, s)), s, 1);
    }
    for (const r of ledger.refunds) {
      if (inRange(r.day, q) && saleMatches(r.sale, q)) addSale(bump(keyOf(r.day, r.sale)), r.sale, -1);
    }
  } else if (metricId === "metrics/sales/items") {
    const keyOf = (day: string, l: Line) =>
      isTimeGroup(group) ? bucketOfDay(day, group) : group === "product" ? l.productId : l.userId;
    for (const l of ledger.lines) {
      if (inRange(l.day, q) && lineMatches(l, q)) addLine(bump(keyOf(l.day, l)), l, 1);
    }
    for (const r of ledger.refunds) {
      if (!inRange(r.day, q)) continue;
      for (const l of r.lines) if (lineMatches(l, q)) addLine(bump(keyOf(r.day, l)), l, -1);
    }
  } else if (metricId === "metrics/sales/refunds") {
    for (const r of ledger.refunds) {
      if (!inRange(r.day, q) || !saleMatches(r.sale, q)) continue;
      const key = isTimeGroup(group) ? bucketOfDay(r.day, group) : group === "user" ? r.sale.userId : r.sale.customerId;
      addRefund(bump(key), r);
    }
  } else if (metricId === "metrics/stock/ready") {
    if (isTimeGroup(group)) {
      for (const bucket of timeSpine(q.from, q.to, group)) {
        const day = positionDayOf(bucket, lastDayOf(bucket, group), q);
        out.set(bucket, day ? stockAt(day, q, ledger) : { ...ZERO_STOCK });
      }
    } else {
      const day = positionDayOf(q.from, q.to, q);
      for (const p of REPORT_PRODUCTS) {
        if (q.product && q.product !== p.id) continue;
        const b = day ? stockOf(p.id, day, ledger) : { ...ZERO_STOCK };
        if (b.units! > 0 || b.ongoing! > 0) out.set(p.id, b);
      }
    }
  } else if (metricId === "metrics/finance/accounts") {
    if (isTimeGroup(group)) {
      // A period cut to the range; one that starts after today has no figures.
      for (const bucket of timeSpine(q.from, q.to, group)) {
        if (bucket > today()) {
          out.set(bucket, { ...ZERO_FINANCE });
          continue;
        }
        const first = bucket > q.from ? bucket : q.from;
        const last = [lastDayOf(bucket, group), q.to].sort()[0]!;
        out.set(bucket, financeBody(ledger, q, first, last));
      }
    } else {
      for (const a of REPORT_ACCOUNTS) {
        const b = financeBody(ledger, q, q.from, q.to, a.id);
        if (Object.values(b).some((v) => v !== 0)) out.set(a.id, b);
      }
    }
  }

  return out;
}

/** The headline: the metric grouped by SUMMARY. A position reads the range's last day (never after today). */
export function metricSummary(metricId: string, q: Query, ledger: Ledger): Body {
  if (metricId === "metrics/stock/ready") {
    const day = positionDayOf(q.from, q.to, q);
    return day ? stockAt(day, q, ledger) : { ...ZERO_STOCK };
  }
  if (metricId === "metrics/finance/accounts") return financeBody(ledger, q, q.from, q.to);

  const out = { ...ZERO[metricId]! };
  for (const b of metricRows(metricId, "daily", q, ledger).values()) {
    for (const k of Object.keys(out)) out[k]! += b[k]!;
  }
  return out;
}

/** The search: keys with figures, ranked by one field, key DESC breaking a tie; limit + 1 → has_next. */
export function metricSearch(
  metricId: string,
  field: string,
  dir: "asc" | "desc",
  group: TableGroup,
  q: Query,
  ledger: Ledger,
  offset: number,
  limit: number,
): { keys: string[]; hasNext: boolean } {
  const rows = [...metricRows(metricId, group, q, ledger).entries()].filter(([, b]) => Object.values(b).some((v) => v !== 0));
  rows.sort(([ka, a], [kb, b]) => {
    const d = (a[field] ?? 0) - (b[field] ?? 0);
    if (d !== 0) return dir === "asc" ? d : -d;
    return ka < kb ? 1 : ka > kb ? -1 : 0;
  });
  const page = rows.slice(offset, offset + limit + 1).map(([k]) => k);

  return { keys: page.slice(0, limit), hasNext: page.length > limit };
}

/** The fill: every asked key, zeros where the metric has nothing. */
export function metricFill(metricId: string, group: TableGroup, keys: string[], q: Query, ledger: Ledger): Record<string, Body> {
  const rows = metricRows(metricId, group, q, ledger);
  return Object.fromEntries(keys.map((k) => [k, rows.get(k) ?? { ...ZERO[metricId]! }]));
}
