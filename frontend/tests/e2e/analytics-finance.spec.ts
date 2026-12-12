import type { APIRequestContext, Page, Request, Response } from "@playwright/test";

import {
  addDays,
  call,
  createCashier,
  createStockedProduct,
  createWarehouse,
  dayKey,
  marker,
  ownerToken,
  parseDay,
  type ProductRec,
  refund,
  rpc,
  sell,
  today,
} from "./_saleReport";
import { expect, test } from "./_helpers";

// Analytics: the FINANCE metric (metrics/finance/accounts, "Cash flow" / "Arus kas", FinanceAnalyticService), driven
// against the real binary from the user's side (the /analytics page) and over the wire (Connect JSON).
//
// The metric reads the Keuangan ledger live, so this spec needs no backdating: every hand-made move takes a date
// (occurred_on / opening_on / paid_on), and the sales, the refund and the reconcile happen today. The ledger, relative
// to today T (local days, the server runs on this machine):
//
//   T-10 09:00  Kas opened with 100.000 (CASH); BCA opened with 0 (BANK); Arsip opened with 0 (CASH, archived: never moves)
//   T-6  08:00  Lama opened with 5.000 (CASH)
//   T-5  09:00  capital 50.000 into Kas
//   T-5  10:00  transfer 30.000 Kas -> BCA
//   T-4  11:00  transfer 5.000 Lama -> Kas; Lama archived at 0
//   T-3  00:30  capital 5.000 out of BCA (a local day's first half hour belongs to that day)
//   T-1  15:00  a supplier paid 10.000 from BCA (PayPurchase, paid_on)
//   T    now    the spec's own warehouse W takes cash into Kas and non-cash into BCA: a cash sale 20.000, a non-cash
//               sale 15.000, a cash sale 8.000 refunded; then Kas is counted 1.000 short and BCA 2.000 over
//
// Every figure is checked against an ORACLE computed from that list of moves (never from the backend), and the moves
// are cross-checked against the ledger itself (ListAccountEntries = the statement, GetFinanceReport = /finance/report).
// The spec's accounts are named by a run marker and every page is opened with acc=<those accounts>, so the figures are
// exact whatever else the database holds; the unfiltered checks compare the backend with itself (rows add up).
// The UI runs in English unless a test switches to Bahasa.

const FIN = "finance_iface.v1.FinanceService";
const FAN = "finance_iface.v1.FinanceAnalyticService";
const METRIC = "metrics/finance/accounts";
const PASSWORD = "Test1234!";

type FieldSpec = { name: string; json: string; en: string; id: string };
const F = (name: string, json: string, en: string, id: string): FieldSpec => ({ name, json, en, id });
const FIELDS: FieldSpec[] = [
  F("opening_balance", "openingBalance", "Opening balance", "Saldo awal"),
  F("money_in", "moneyIn", "Money in", "Uang masuk"),
  F("money_out", "moneyOut", "Money out", "Uang keluar"),
  F("closing_balance", "closingBalance", "Closing balance", "Saldo akhir"),
  F("sales_in", "salesIn", "Sales in", "Penjualan masuk"),
  F("refunds_out", "refundsOut", "Refunds out", "Refund keluar"),
  F("supplier_payments_out", "supplierPaymentsOut", "Supplier payments", "Bayar pemasok"),
  F("transfers_in", "transfersIn", "Transfers in", "Transfer masuk"),
  F("transfers_out", "transfersOut", "Transfers out", "Transfer keluar"),
  F("capital_in", "capitalIn", "Capital in", "Modal masuk"),
  F("capital_out", "capitalOut", "Capital out", "Modal keluar"),
  F("adjustments_in", "adjustmentsIn", "Adjustments in", "Penyesuaian masuk"),
  F("adjustments_out", "adjustmentsOut", "Adjustments out", "Penyesuaian keluar"),
  F("opening_entries_in", "openingEntriesIn", "New accounts", "Akun baru"),
];
const NAMES = FIELDS.map((f) => f.name);
type Fig = Record<string, number>;

// ---- days -------------------------------------------------------------------------------------------------------------

const T = () => today();
const d = (n: number) => dayKey(addDays(T(), n));
/** Unix seconds of local hh:mm on the day n days from today. */
const at = (n: number, h: number, mi: number) =>
  Math.floor(new Date(T().getFullYear(), T().getMonth(), T().getDate() + n, h, mi).getTime() / 1000);
const dayOfUnix = (sec: number) => dayKey(new Date(sec * 1000));
const startUnix = (day: string) => Math.floor(parseDay(day).getTime() / 1000);
const nextDay = (day: string) => dayKey(addDays(parseDay(day), 1));

// ---- the ledger and its oracle -------------------------------------------------------------------------------------

type Kind = "OPENING" | "CAPITAL" | "TRANSFER" | "SALE" | "SALE_REFUND" | "SUPPLIER_PAYMENT" | "ADJUSTMENT";
type AccKey = "kas" | "bca" | "lama" | "arsip";
type Move = { acc: AccKey; at: number; day: string; kind: Kind; amount: number };
type Ledger = {
  m: string;
  warehouseId: string;
  mainWarehouseId: string;
  acc: Record<AccKey, { id: string; name: string }>;
  moves: Move[];
  products: Record<"P1" | "P2" | "P3", ProductRec>;
  po2: { id: string; total: number };
  admin: { email: string };
  cashier: { email: string; token: string };
};

const zeroFig = (): Fig => Object.fromEntries(NAMES.map((n) => [n, 0]));
const isZero = (f: Fig) => NAMES.every((n) => f[n] === 0);
function sumFigs(figs: Fig[]): Fig {
  const out = zeroFig();
  for (const f of figs) for (const n of NAMES) out[n] += f[n] ?? 0;
  return out;
}

/** One account's figures over the span [first, last] (never read past today), from its moves. */
function accFig(moves: Move[], first: string, last: string): Fig {
  const tk = d(0);
  const end = last < tk ? last : tk;
  const f = zeroFig();
  for (const mv of moves) {
    if (mv.day > tk) continue;
    if (mv.day < first) {
      f.opening_balance += mv.amount;
      continue;
    }
    if (mv.day > end) continue;
    const inn = Math.max(mv.amount, 0);
    const out = Math.max(-mv.amount, 0);
    f.money_in += inn;
    f.money_out += out;
    if (mv.kind === "SALE") f.sales_in += mv.amount;
    if (mv.kind === "SALE_REFUND") f.refunds_out += -mv.amount;
    if (mv.kind === "SUPPLIER_PAYMENT") f.supplier_payments_out += -mv.amount;
    if (mv.kind === "OPENING") f.opening_entries_in += mv.amount;
    if (mv.kind === "TRANSFER") {
      f.transfers_in += inn;
      f.transfers_out += out;
    }
    if (mv.kind === "CAPITAL") {
      f.capital_in += inn;
      f.capital_out += out;
    }
    if (mv.kind === "ADJUSTMENT") {
      f.adjustments_in += inn;
      f.adjustments_out += out;
    }
  }
  f.closing_balance = f.opening_balance + f.money_in - f.money_out;
  return f;
}

/** The account rows of a range: id -> figures, only the accounts with a balance or a movement. */
function accountRows(L: Ledger, accs: AccKey[], from: string, to: string): Map<string, Fig> {
  const out = new Map<string, Fig>();
  for (const a of accs) {
    const f = accFig(
      L.moves.filter((m) => m.acc === a),
      from,
      to,
    );
    if (!isZero(f)) out.set(L.acc[a].id, f);
  }
  return out;
}

type TimeGroup = "daily" | "weekly" | "monthly" | "yearly";
function periodStart(g: TimeGroup, day: string): string {
  const x = parseDay(day);
  if (g === "daily") return day;
  if (g === "weekly") return dayKey(addDays(x, -((x.getDay() + 6) % 7)));
  if (g === "monthly") return dayKey(new Date(x.getFullYear(), x.getMonth(), 1));
  return dayKey(new Date(x.getFullYear(), 0, 1));
}
function periodLast(g: TimeGroup, key: string): string {
  const x = parseDay(key);
  if (g === "daily") return key;
  if (g === "weekly") return dayKey(addDays(x, 6));
  if (g === "monthly") return dayKey(new Date(x.getFullYear(), x.getMonth() + 1, 0));
  return dayKey(new Date(x.getFullYear(), 11, 31));
}
/** Every period of the range, oldest first. */
function periodKeys(g: TimeGroup, from: string, to: string): string[] {
  const keys: string[] = [];
  for (let k = periodStart(g, from); k <= to; k = nextDay(periodLast(g, k))) keys.push(k);
  return keys;
}
/** A period's figures over the accounts: cut to the range; a period starting after today is all zero. */
function periodFig(L: Ledger, accs: AccKey[], g: TimeGroup, key: string, from: string, to: string): Fig {
  if (key > d(0)) return zeroFig();
  const first = key > from ? key : from;
  const last = periodLast(g, key) < to ? periodLast(g, key) : to;
  return sumFigs(accs.map((a) => accFig(L.moves.filter((m) => m.acc === a), first, last)));
}

// ---- the wire ---------------------------------------------------------------------------------------------------------

const GROUP: Record<string, string> = {
  summary: "GROUP_TYPE_SUMMARY",
  daily: "GROUP_TYPE_DAILY",
  weekly: "GROUP_TYPE_WEEKLY",
  monthly: "GROUP_TYPE_MONTHLY",
  yearly: "GROUP_TYPE_YEARLY",
  account: "GROUP_TYPE_ACCOUNT",
};
const isTime = (g: string) => g === "daily" || g === "weekly" || g === "monthly" || g === "yearly";
const dateF = (from: string, to: string) => ({ dateRangeFilter: { dateMin: from, dateMax: to } });
const accF = (ids: string[]) => ({ accountFilter: { accountIds: ids } });

function toFig(raw: unknown): Fig {
  const o = (raw ?? {}) as Record<string, unknown>;
  return Object.fromEntries(FIELDS.map((f) => [f.name, Number(o[f.json] ?? 0)]));
}

type DataAnswer = { summary?: Fig; items?: Record<string, Fig>; asOf: number; code: string; message: string };

async function finData(
  request: APIRequestContext,
  token: string,
  group: string,
  filters: unknown[],
  keys?: string[],
  warehouseId?: string,
): Promise<DataAnswer> {
  const body: Record<string, unknown> = { groupBy: GROUP[group], filters, metricIds: [METRIC] };
  if (keys) body.keys = isTime(group) ? { days: { days: keys } } : { ids: { ids: keys } };
  const r = await rpc(request, token, `${FAN}/MetricData`, body, warehouseId);
  const out: DataAnswer = { asOf: Number(r.body.asOfUnix ?? 0), code: r.code, message: r.message };
  if (r.code !== "ok") return out;
  const md = ((r.body.metricDatas ?? []) as Array<Record<string, unknown>>)[0] ?? {};
  const c = Object.keys(md)[0] ?? "";
  if (c === "financeAccountsSummary") out.summary = toFig(md[c]);
  else if (c === "financeAccountsByKey") {
    const raw = ((md[c] ?? {}) as { items?: Record<string, unknown> }).items ?? {};
    out.items = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, toFig(v)]));
  } else throw new Error(`unexpected MetricData case ${c}: ${JSON.stringify(md)}`);
  return out;
}

async function summary(request: APIRequestContext, token: string, filters: unknown[], wh?: string): Promise<Fig> {
  const r = await finData(request, token, "summary", filters, undefined, wh);
  expect(r.code, `MetricData SUMMARY: ${r.message}`).toBe("ok");
  expect(r.summary, "a SUMMARY answers the summary case").toBeDefined();
  return r.summary!;
}

async function byKey(request: APIRequestContext, token: string, group: string, filters: unknown[], keys: string[]) {
  const r = await finData(request, token, group, filters, keys);
  expect(r.code, `MetricData ${group}: ${r.message}`).toBe("ok");
  expect(Object.keys(r.items ?? {}).sort(), `${group}: every asked key comes back, and only those`).toEqual([...keys].sort());
  return r.items!;
}

async function finSearch(
  request: APIRequestContext,
  token: string,
  group: string,
  filters: unknown[],
  field: string,
  dir: "desc" | "asc",
  offset = 0,
  limit = 25,
): Promise<{ keys: string[]; hasNext: boolean; body: Record<string, unknown> }> {
  const r = await rpc(request, token, `${FAN}/MetricSearch`, {
    groupBy: GROUP[group],
    filters,
    sort: { metricId: METRIC, field, sortType: dir === "asc" ? "SORT_TYPE_ASC" : "SORT_TYPE_DESC" },
    page: { offset, limit },
  });
  expect(r.code, `MetricSearch ${group} ${field} ${dir}: ${r.message}`).toBe("ok");
  const k = (r.body.keys ?? {}) as { ids?: { ids?: string[] }; days?: { days?: string[] } };
  return { keys: (isTime(group) ? k.days?.days : k.ids?.ids) ?? [], hasNext: Boolean(r.body.hasNext), body: r.body };
}

/** Every key of a search, page by page. */
async function allKeys(
  request: APIRequestContext,
  token: string,
  group: string,
  filters: unknown[],
  field: string,
  dir: "desc" | "asc",
  limit: number,
): Promise<{ keys: string[]; pages: number }> {
  const keys: string[] = [];
  let pages = 0;
  for (let offset = 0; ; offset += limit) {
    const p = await finSearch(request, token, group, filters, field, dir, offset, limit);
    pages++;
    expect(p.body.total, "no total: the search reads limit + 1").toBeUndefined();
    keys.push(...p.keys);
    if (!p.hasNext) break;
    expect(p.keys.length, "a page announcing a next one is full").toBe(limit);
    expect(pages, "paging ends").toBeLessThan(200);
  }
  return { keys, pages };
}

/** The oracle's ranking: the field's value, the key DESC on a tie. */
function rank(rows: Map<string, Fig>, field: string, dir: "desc" | "asc"): string[] {
  return [...rows.entries()]
    .sort(([ka, a], [kb, b]) => {
      if (a[field] !== b[field]) return dir === "desc" ? b[field] - a[field] : a[field] - b[field];
      return ka < kb ? 1 : ka > kb ? -1 : 0;
    })
    .map(([k]) => k);
}

// ---- seeding through the real RPCs -------------------------------------------------------------------------------------

type EntryJson = { kind: string; amount?: string; occurredAt?: string; balanceAfter?: string; seq?: string };

async function entries(request: APIRequestContext, token: string, accountId: string): Promise<EntryJson[]> {
  const r = await call<{ entries?: EntryJson[] }>(request, token, `${FIN}/ListAccountEntries`, { accountId, limit: 1000 });
  return r.entries ?? [];
}

async function balanceOf(request: APIRequestContext, token: string, id: string): Promise<number> {
  const r = await call<{ account: { balance?: string } }>(request, token, `${FIN}/GetAccount`, { id });
  return Number(r.account.balance ?? 0);
}

async function receivedPo(request: APIRequestContext, token: string, wh: string, tag: string, qty: number, cost: number) {
  const prod = await call<{ product: { id: string } }>(request, token, "inventory_iface.v1.ProductService/CreateProduct", {
    sku: `FA-PO-${tag}`,
    name: `FA PO ${tag}`,
    unit: "pcs",
    unitPrice: String(cost * 2),
  });
  const sup = await call<{ supplier: { id: string } }>(request, token, "inventory_iface.v1.SupplierService/CreateSupplier", {
    code: `FA${tag}`,
    name: `FA Supplier ${tag}`,
  });
  const po = await call<{ order: { id: string; items: Array<{ id: string }> } }>(
    request,
    token,
    "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder",
    { supplierId: sup.supplier.id, items: [{ productId: prod.product.id, orderedQty: qty, unitCostPrice: String(cost) }] },
    wh,
  );
  await call(request, token, "purchasing_iface.v1.PurchaseOrderService/SendPurchaseOrder", { id: po.order.id }, wh);
  await call(
    request,
    token,
    "purchasing_iface.v1.PurchaseReceiptService/CreateReceipt",
    {
      purchaseOrderId: po.order.id,
      lines: [{ purchaseOrderItemId: po.order.items[0].id, qty, batchNumber: `FA-PO-${tag}-B`, expiryDate: "2099-12-31" }],
    },
    wh,
  );
  return { id: po.order.id, total: qty * cost };
}

/** Wait until the ledger holds `n` entries of a kind on an account (money events arrive through the bus). */
async function waitEntries(request: APIRequestContext, token: string, accountId: string, kind: string, n: number) {
  await expect
    .poll(async () => (await entries(request, token, accountId)).filter((e) => e.kind === kind).length, {
      timeout: 20_000,
      message: `${n} ${kind} entries on ${accountId}`,
    })
    .toBe(n);
}

let ledgerP: Promise<Ledger> | null = null;
function ledger(request: APIRequestContext): Promise<Ledger> {
  ledgerP ??= seedLedger(request);
  return ledgerP;
}

async function seedLedger(request: APIRequestContext): Promise<Ledger> {
  const owner = await ownerToken(request);
  const m = marker();
  const W = await createWarehouse(request, owner, `FA${m}`, `FA ${m} Gudang`);
  const moves: Move[] = [];
  const push = (acc: AccKey, atSec: number, kind: Kind, amount: number) =>
    moves.push({ acc, at: atSec, day: dayOfUnix(atSec), kind, amount });

  const acc = {} as Ledger["acc"];
  const open = async (key: AccKey, type: string, name: string, opening: number, on: number, extra = {}) => {
    const r = await call<{ account: { id: string } }>(request, owner, `${FIN}/CreateAccount`, {
      type,
      name,
      openingBalance: opening,
      openingOn: on,
      ...extra,
    });
    acc[key] = { id: r.account.id, name };
    push(key, on, "OPENING", opening);
  };
  await open("kas", "ACCOUNT_TYPE_CASH", `FA ${m} Kas`, 100_000, at(-10, 9, 0));
  await open("bca", "ACCOUNT_TYPE_BANK", `FA ${m} BCA`, 0, at(-10, 9, 0), { provider: "BCA", accountNumber: `88${m}` });
  await open("arsip", "ACCOUNT_TYPE_CASH", `FA ${m} Arsip`, 0, at(-10, 9, 0));
  await call(request, owner, `${FIN}/ArchiveAccount`, { id: acc.arsip.id });
  await open("lama", "ACCOUNT_TYPE_CASH", `FA ${m} Lama`, 5_000, at(-6, 8, 0));

  const capital = async (key: AccKey, dir: "IN" | "OUT", amount: number, on: number) => {
    await call(request, owner, `${FIN}/RecordCapital`, {
      accountId: acc[key].id,
      direction: `CAPITAL_DIRECTION_${dir}`,
      amount,
      occurredOn: on,
      note: `fa ${m}`,
    });
    push(key, on, "CAPITAL", dir === "IN" ? amount : -amount);
  };
  const transfer = async (from: AccKey, to: AccKey, amount: number, on: number) => {
    await call(request, owner, `${FIN}/TransferFunds`, {
      fromAccountId: acc[from].id,
      toAccountId: acc[to].id,
      amount,
      occurredOn: on,
      note: `fa ${m}`,
    });
    push(from, on, "TRANSFER", -amount);
    push(to, on, "TRANSFER", amount);
  };
  await capital("kas", "IN", 50_000, at(-5, 9, 0));
  await transfer("kas", "bca", 30_000, at(-5, 10, 0));
  await transfer("lama", "kas", 5_000, at(-4, 11, 0));
  await call(request, owner, `${FIN}/ArchiveAccount`, { id: acc.lama.id });
  await capital("bca", "OUT", 5_000, at(-3, 0, 30));

  // A supplier paid from BCA yesterday (the payment is an event: it posts through the bus).
  const po1 = await receivedPo(request, owner, W, `${m}1`, 10, 1_000);
  await call(request, owner, "purchasing_iface.v1.PurchasePaymentService/PayPurchase", {
    purchaseOrderId: po1.id,
    amount: 10_000,
    accountId: acc.bca.id,
    paidOn: at(-1, 15, 0),
  });
  push("bca", at(-1, 15, 0), "SUPPLIER_PAYMENT", -10_000);
  const po2 = await receivedPo(request, owner, W, `${m}2`, 4, 1_000); // paid by scenario 6

  // The warehouse's takings: cash into Kas, non-cash into BCA.
  await call(request, owner, `${FIN}/SetWarehouseAccounts`, {
    warehouseId: W,
    cashAccountId: acc.kas.id,
    nonCashAccountId: acc.bca.id,
  });
  const products = {
    P1: await createStockedProduct(request, owner, W, `FA-${m}-P1`, `FA ${m} Satu`, 20_000, 9_000, 20),
    P2: await createStockedProduct(request, owner, W, `FA-${m}-P2`, `FA ${m} Dua`, 15_000, 7_000, 20),
    P3: await createStockedProduct(request, owner, W, `FA-${m}-P3`, `FA ${m} Tiga`, 8_000, 3_000, 20),
  };
  const cashier = await createCashier(request, owner, `FA${m}`, [W]);
  const s1 = await sell(request, cashier.token, W, [{ product: products.P1, qty: 1 }], { payment: "PAYMENT_SOURCE_CASH" });
  const s2 = await sell(request, cashier.token, W, [{ product: products.P2, qty: 1 }], { payment: "PAYMENT_SOURCE_NON_CASH" });
  const s3 = await sell(request, cashier.token, W, [{ product: products.P3, qty: 1 }], { payment: "PAYMENT_SOURCE_CASH" });
  expect([s1.total, s2.total, s3.total]).toEqual([20_000, 15_000, 8_000]);
  push("kas", s1.completedAt, "SALE", 20_000);
  push("bca", s2.completedAt, "SALE", 15_000);
  push("kas", s3.completedAt, "SALE", 8_000);
  const refundedAt = await refund(request, owner, s3.id, true);
  push("kas", refundedAt, "SALE_REFUND", -8_000);

  await waitEntries(request, owner, acc.kas.id, "ENTRY_KIND_SALE", 2);
  await waitEntries(request, owner, acc.kas.id, "ENTRY_KIND_SALE_REFUND", 1);
  await waitEntries(request, owner, acc.bca.id, "ENTRY_KIND_SALE", 1);
  await waitEntries(request, owner, acc.bca.id, "ENTRY_KIND_SUPPLIER_PAYMENT", 1);

  // Counted: Kas one short, BCA two over.
  const reconcile = async (key: AccKey, diff: number, note: string) => {
    const book = await balanceOf(request, owner, acc[key].id);
    const r = await call<{ difference?: string }>(request, owner, `${FIN}/ReconcileAccount`, {
      accountId: acc[key].id,
      actualBalance: book + diff,
      note,
    });
    expect(Number(r.difference ?? 0), `${key} reconcile difference`).toBe(diff);
    push(key, Math.floor(Date.now() / 1000), "ADJUSTMENT", diff);
  };
  await reconcile("kas", -1_000, "one short");
  await reconcile("bca", 2_000, "found two");

  // An admin (PHARMACIST) for the roles scenario.
  const adminEmail = `fa-admin-${m.toLowerCase()}@e2e.local`;
  const admin = await call<{ user: { id: string } }>(request, owner, "user_iface.v1.UserService/CreateUser", {
    email: adminEmail,
    name: `FA Admin ${m}`,
    password: PASSWORD,
    role: "ROLE_PHARMACIST",
  });
  await call(request, owner, "warehouse_iface.v1.WarehouseService/GrantWarehouseAccess", {
    userId: admin.user.id,
    warehouseId: W,
    isDefault: false,
  });

  const whs = await call<{ warehouses?: Array<{ id: string; code: string }> }>(
    request,
    owner,
    "warehouse_iface.v1.WarehouseService/ListWarehouses",
    { query: "MAIN", limit: 50 },
  );
  const main = (whs.warehouses ?? []).find((w) => w.code === "MAIN");
  expect(main, "the seeded MAIN warehouse").toBeDefined();

  const L: Ledger = {
    m,
    warehouseId: W,
    mainWarehouseId: main!.id,
    acc,
    moves,
    products,
    po2,
    admin: { email: adminEmail },
    cashier: { email: cashier.email, token: cashier.token },
  };

  // The oracle's moves ARE the ledger: same balance, same number of entries, every entry on the day the oracle says.
  for (const key of Object.keys(acc) as AccKey[]) {
    const mine = moves.filter((x) => x.acc === key);
    expect(await balanceOf(request, owner, acc[key].id), `${key}: balance = the oracle's`).toBe(
      mine.reduce((a, x) => a + x.amount, 0),
    );
    const es = await entries(request, owner, acc[key].id);
    expect(es.length, `${key}: one ledger entry per move`).toBe(mine.length);
    expect(
      es.map((e) => `${dayOfUnix(Number(e.occurredAt ?? 0))} ${Number(e.amount ?? 0)}`).sort(),
      `${key}: the entries' days and amounts`,
    ).toEqual(mine.map((x) => `${x.day} ${x.amount}`).sort());
  }
  return L;
}

// ---- the page ---------------------------------------------------------------------------------------------------------

const MONEY: Record<string, Intl.NumberFormat> = {
  en: new Intl.NumberFormat("en-US", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }),
  id: new Intl.NumberFormat("id", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }),
};
const DAY: Record<string, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat("en", { dateStyle: "medium" }),
  id: new Intl.DateTimeFormat("id", { dateStyle: "medium" }),
};
const norm = (s: string) => s.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const money = (v: number, lang = "en") => norm(MONEY[lang].format(v));
const dayLabel = (key: string, lang = "en") => norm(DAY[lang].format(parseDay(key)));

type DomRow = { key: string; label: string; cells: string[] };
type Tile = { label: string; value: string; caption: string };

function reportUrl(o: { g: string; from: string; to: string; acc?: string[]; s?: string; n?: number }): string {
  const p = new URLSearchParams({ g: o.g, m: METRIC, r: `${o.from}..${o.to}` });
  if (o.acc?.length) p.set("acc", o.acc.join(","));
  if (o.s) p.set("s", o.s);
  if (o.n) p.set("n", String(o.n));
  return `/analytics?${p.toString()}`;
}

async function openReport(page: Page, L: Ledger, url: string, lang?: "en" | "id") {
  await page.addInitScript(
    ([w, l]) => {
      localStorage.setItem("justmart_warehouse_id", w);
      if (l) localStorage.setItem("justmart_lang", l);
    },
    [L.warehouseId, lang ?? ""] as const,
  );
  await page.goto(url);
  await expect(page.getByTestId("analytics-shape")).toBeVisible();
}

const tableRows = (page: Page) => page.locator('[data-testid="metric-table"] tbody tr[data-row-key]');

async function readRows(page: Page): Promise<DomRow[]> {
  return tableRows(page).evaluateAll((trs) =>
    trs.map((tr) => {
      const cells = [...tr.querySelectorAll("td")].map((td) =>
        (td.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim(),
      );
      return { key: tr.getAttribute("data-row-key") ?? "", label: cells[0] ?? "", cells: cells.slice(1) };
    }),
  );
}

async function readTiles(page: Page): Promise<Tile[]> {
  return page
    .getByTestId("analytics-headline")
    .locator("dl")
    .evaluateAll((dls) =>
      dls.map((dl) => {
        const t = (el: Element | null | undefined) =>
          (el?.textContent ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
        const kids = [...dl.children];
        return { label: t(dl.querySelector("dt")), value: t(kids[1]), caption: t(kids[2]) };
      }),
    );
}

/** The DOM rows a set of figures must render as (cells in proto order). */
function expectedRows(rows: Array<{ key: string; label: string; fig: Fig }>, lang = "en"): DomRow[] {
  return rows.map((r) => ({ key: r.key, label: r.label, cells: NAMES.map((n) => money(r.fig[n], lang)) }));
}

/** The headline a summary must render as: one tile per field, the sorted one first; positions say when they stand. */
function expectedTiles(sum: Fig, from: string, to: string, lang: "en" | "id" = "en", lead?: string): Tile[] {
  const tk = d(0);
  const words =
    lang === "en"
      ? { start: (x: string) => `at the start of ${x}`, on: (x: string) => `on ${x}` }
      : { start: (x: string) => `pada awal ${x}`, on: (x: string) => `per ${x}` };
  const ordered = lead ? [FIELDS.find((f) => f.name === lead)!, ...FIELDS.filter((f) => f.name !== lead)] : FIELDS;
  return ordered.map((f) => {
    let caption = "";
    if (f.name === "opening_balance") caption = from <= tk ? words.start(dayLabel(from, lang)) : words.on(dayLabel(tk, lang));
    if (f.name === "closing_balance") caption = words.on(dayLabel(to < tk ? to : tk, lang));
    return { label: lang === "en" ? f.en : f.id, value: money(sum[f.name], lang), caption };
  });
}

async function expectPage(page: Page, rows: DomRow[], tiles: Tile[], what: string) {
  await expect.poll(() => readRows(page), { timeout: 15_000, message: `${what}: the table` }).toEqual(rows);
  await expect.poll(() => readTiles(page), { timeout: 15_000, message: `${what}: the headline` }).toEqual(tiles);
}

/** Every finance analytic call the page sends from now on, with its warehouse header. */
function recordFinanceCalls(page: Page): Array<{ method: string; wh: string; body: Record<string, unknown> }> {
  const calls: Array<{ method: string; wh: string; body: Record<string, unknown> }> = [];
  page.on("request", (req: Request) => {
    const mm = req.url().match(/\/api\/finance_iface\.v1\.FinanceAnalyticService\/(\w+)$/);
    if (mm) {
      calls.push({ method: mm[1], wh: req.headers()["x-warehouse-id"] ?? "", body: (req.postDataJSON() ?? {}) as Record<string, unknown> });
    }
  });
  return calls;
}

function storageFor(baseURL: string, access: string, refresh: string, warehouseId: string) {
  return {
    cookies: [],
    origins: [
      {
        origin: baseURL,
        localStorage: [
          { name: "justmart_access_token", value: access },
          { name: "justmart_refresh_token", value: refresh },
          { name: "justmart_warehouse_id", value: warehouseId },
        ],
      },
    ],
  };
}

async function loginTokens(request: APIRequestContext, email: string) {
  const r = await rpc(request, null, "user_iface.v1.AuthService/Login", { email, password: PASSWORD });
  expect(r.code, `login ${email}: ${r.message}`).toBe("ok");
  return { access: String(r.body.accessToken), refresh: String(r.body.refreshToken) };
}

function watchConsole(p: Page): string[] {
  const errors: string[] = [];
  p.on("console", (msg) => {
    if (msg.type() === "error" && !/401 \(Unauthorized\)|404 \(Not Found\)/.test(msg.text())) errors.push(msg.text());
  });
  p.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

// =====================================================================================================================

test.describe("analytics finance metric (metrics/finance/accounts)", () => {
  test.describe.configure({ timeout: 180_000 });

  test("1. g=account: each account row matches the ledger (statement + finance report); closing = opening + in - out on every row; every tile = the sum of the rows", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const from = d(-7);
    const to = d(0);
    const mine: AccKey[] = ["kas", "bca", "lama", "arsip"];
    const ids = mine.map((k) => L.acc[k].id);
    const oracle = accountRows(L, mine, from, to);

    // The oracle itself, written out (Kas 100.000 -> 144.000, BCA 0 -> 32.000, Lama 0 -> 0 with 5.000 through it).
    const kas = oracle.get(L.acc.kas.id)!;
    expect(kas).toMatchObject({ opening_balance: 100_000, money_in: 83_000, money_out: 39_000, closing_balance: 144_000 });
    expect(kas).toMatchObject({ sales_in: 28_000, refunds_out: 8_000, transfers_in: 5_000, transfers_out: 30_000, capital_in: 50_000, adjustments_out: 1_000 });
    expect(oracle.get(L.acc.bca.id)).toMatchObject({ opening_balance: 0, money_in: 47_000, money_out: 15_000, closing_balance: 32_000 });
    expect(oracle.get(L.acc.lama.id)).toMatchObject({ opening_balance: 0, money_in: 5_000, money_out: 5_000, closing_balance: 0 });
    expect(oracle.has(L.acc.arsip.id), "Arsip (archived, 0, never moved) has no row").toBe(false);

    // Over the wire: the rows and the headline.
    const items = await byKey(request, owner, "account", [dateF(from, to), accF(ids)], ids);
    for (const k of mine) {
      expect(items[L.acc[k].id], `${k}: MetricData`).toEqual(oracle.get(L.acc[k].id) ?? zeroFig());
    }
    const head = await summary(request, owner, [dateF(from, to), accF(ids)]);
    expect(head, "the headline = the sum of the account rows").toEqual(sumFigs([...oracle.values()]));

    // The ledger says the same: the statement (ListAccountEntries) and the finance report for the same days.
    for (const k of ["kas", "bca", "lama"] as AccKey[]) {
      const f = oracle.get(L.acc[k].id)!;
      const es = await entries(request, owner, L.acc[k].id);
      const inRange = es.filter((e) => {
        const day = dayOfUnix(Number(e.occurredAt ?? 0));
        return day >= from && day <= to;
      });
      const before = es.filter((e) => dayOfUnix(Number(e.occurredAt ?? 0)) < from);
      const amounts = inRange.map((e) => Number(e.amount ?? 0));
      expect(amounts.filter((a) => a > 0).reduce((a, b) => a + b, 0), `${k}: statement money in`).toBe(f.money_in);
      expect(-amounts.filter((a) => a < 0).reduce((a, b) => a + b, 0), `${k}: statement money out`).toBe(f.money_out);
      const lastBefore = before.sort((a, b) => Number(b.seq) - Number(a.seq))[0];
      expect(Number(lastBefore?.balanceAfter ?? 0), `${k}: the statement's balance before the range`).toBe(f.opening_balance);
      const newest = [...es].sort((a, b) => Number(b.seq) - Number(a.seq))[0];
      expect(Number(newest.balanceAfter ?? 0), `${k}: the statement's newest balance`).toBe(f.closing_balance);

      const rep = await call<{
        total?: Record<string, string>;
        accounts?: Array<{ accountId: string; openingBalance?: string; closingBalance?: string }>;
      }>(request, owner, `${FIN}/GetFinanceReport`, {
        fromUnix: startUnix(from),
        toUnix: startUnix(nextDay(to)),
        accountIds: [L.acc[k].id],
      });
      const t = (x: string) => Number(rep.total?.[x] ?? 0);
      expect(
        {
          opening: t("openingBalance"),
          closing: t("closingBalance"),
          sales: t("sales"),
          refunds: t("saleRefunds"),
          supplier: t("supplierPayments"),
          transfers: t("transfers"),
          capital: t("capital"),
          adjustments: t("adjustments"),
          openings: t("openingEntries"),
        },
        `${k}: /finance/report for the same days`,
      ).toEqual({
        opening: f.opening_balance,
        closing: f.closing_balance,
        sales: f.sales_in,
        refunds: 0 - f.refunds_out + 0,
        supplier: 0 - f.supplier_payments_out + 0,
        transfers: f.transfers_in - f.transfers_out,
        capital: f.capital_in - f.capital_out,
        adjustments: f.adjustments_in - f.adjustments_out,
        openings: f.opening_entries_in,
      });
    }

    // The page: three rows (Arsip none), ranked by opening balance (the default), the key DESC on a tie.
    await openReport(page, L, reportUrl({ g: "account", from, to, acc: ids }));
    const order = rank(oracle, "opening_balance", "desc");
    const nameOf = new Map(mine.map((k) => [L.acc[k].id, L.acc[k].name]));
    const want = expectedRows(order.map((id) => ({ key: id, label: nameOf.get(id)!, fig: oracle.get(id)! })));
    await expectPage(page, want, expectedTiles(sumFigs([...oracle.values()]), from, to), "Kas/BCA/Lama/Arsip by account");
    await expect(page.locator('[data-testid="metric-table"] thead tr').first().locator("th")).toHaveText(["Account", "Cash flow"]);
    await expect(page.locator('[data-testid="metric-table"] thead tr').nth(1).locator("th")).toHaveText(FIELDS.map((f) => f.en));

    // Read back off the screen: closing = opening + in - out on every row, and every tile = the sum of the rows.
    const parse = (s: string) => Number(s.replace(/[^\d-]/g, ""));
    const shown = await readRows(page);
    for (const r of shown) {
      const v = (n: string) => parse(r.cells[NAMES.indexOf(n)]);
      expect(v("closing_balance"), `${r.label}: closing = opening + money in - money out`).toBe(
        v("opening_balance") + v("money_in") - v("money_out"),
      );
      expect(v("money_in"), `${r.label}: money in = its kinds`).toBe(
        v("sales_in") + v("transfers_in") + v("capital_in") + v("adjustments_in") + v("opening_entries_in"),
      );
      expect(v("money_out"), `${r.label}: money out = its kinds`).toBe(
        v("refunds_out") + v("supplier_payments_out") + v("transfers_out") + v("capital_out") + v("adjustments_out"),
      );
    }
    const tiles = await readTiles(page);
    for (const f of FIELDS) {
      const tile = tiles.find((x) => x.label === f.en)!;
      expect(parse(tile.value), `tile ${f.en} = the sum of the rows`).toBe(
        shown.reduce((a, r) => a + parse(r.cells[NAMES.indexOf(f.name)]), 0),
      );
    }

    // The statement page itself: Kas's balance is the range's closing (the range ends today).
    await page.goto(`/finance/accounts/${L.acc.kas.id}`);
    await expect(page.getByRole("heading", { name: L.acc.kas.name, exact: true })).toBeVisible();
    await expect(
      page.getByText("Balance", { exact: true }).first().locator("xpath=following-sibling::*[1]").locator("span").first(),
    ).toHaveText(money(kas.closing_balance));

    // Every account in the shop (no filter): every row's identity holds and the headline is the sum of every row of
    // every page (the backend against itself: other specs' accounts live here too).
    const all = await allKeys(request, owner, "account", [dateF(from, to)], "closing_balance", "desc", 7);
    expect(all.keys).toEqual(expect.arrayContaining(order));
    expect(all.keys).not.toContain(L.acc.arsip.id);
    const allRows: Fig[] = [];
    for (let i = 0; i < all.keys.length; i += 25) {
      const page25 = all.keys.slice(i, i + 25);
      const it = await byKey(request, owner, "account", [dateF(from, to)], page25);
      for (const k of page25) {
        const f = it[k];
        expect(isZero(f), `${k}: a searched account has something`).toBe(false);
        expect(f.closing_balance, `${k}: closing = opening + in - out`).toBe(f.opening_balance + f.money_in - f.money_out);
        allRows.push(f);
      }
    }
    expect(await summary(request, owner, [dateF(from, to)]), "the unfiltered headline = every row of every page").toEqual(
      sumFigs(allRows),
    );
    const rep = await call<{ total?: Record<string, string> }>(request, owner, `${FIN}/GetFinanceReport`, {
      fromUnix: startUnix(from),
      toUnix: startUnix(nextDay(to)),
    });
    const s = sumFigs(allRows);
    expect(
      [Number(rep.total?.openingBalance ?? 0), Number(rep.total?.closingBalance ?? 0), Number(rep.total?.transfers ?? 0)],
      "the whole shop: the finance report's opening, closing and net transfers",
    ).toEqual([s.opening_balance, s.closing_balance, s.transfers_in - s.transfers_out]);
  });

  test("2. the opening is the balance at the START of the first day (its own moves are money in/out); captions 'at the start of' / 'on', never after today, in en and id", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const mine: AccKey[] = ["kas", "bca", "lama"];
    const ids = mine.map((k) => L.acc[k].id);

    // A range starting on T-5: that day's capital (50.000 in) and transfer (30.000 Kas -> BCA) are movements.
    const from = d(-5);
    const to = d(0);
    const sum = sumFigs([...accountRows(L, mine, from, to).values()]);
    expect(sum.opening_balance, "Kas 100.000 + BCA 0 + Lama 5.000 at the start of T-5").toBe(105_000);
    expect(sum.capital_in, "T-5's capital is IN the range").toBe(50_000);
    expect(sum.transfers_out, "T-5's transfer is IN the range").toBe(35_000);
    expect(await summary(request, owner, [dateF(from, to), accF(ids)])).toEqual(sum);
    // One day later the opening has taken them in.
    const later = sumFigs([...accountRows(L, mine, d(-4), to).values()]);
    expect(later.opening_balance).toBe(105_000 + 50_000);
    expect(await summary(request, owner, [dateF(d(-4), to), accF(ids)])).toEqual(later);

    await openReport(page, L, reportUrl({ g: "account", from, to, acc: ids }));
    await expect.poll(() => readTiles(page)).toEqual(expectedTiles(sum, from, to));
    const tiles = await readTiles(page);
    expect(tiles[0]).toEqual({ label: "Opening balance", value: money(105_000), caption: `at the start of ${dayLabel(from)}` });
    expect(tiles[3]).toEqual({ label: "Closing balance", value: money(sum.closing_balance), caption: `on ${dayLabel(to)}` });
    expect(tiles.filter((t) => t.caption !== "").length, "only the two balances carry a moment").toBe(2);

    // A range that ends before today: the closing stands on its last day.
    const past = sumFigs([...accountRows(L, mine, d(-7), d(-2)).values()]);
    await openReport(page, L, reportUrl({ g: "account", from: d(-7), to: d(-2), acc: ids }));
    await expect.poll(() => readTiles(page)).toEqual(expectedTiles(past, d(-7), d(-2)));
    expect((await readTiles(page))[3].caption).toBe(`on ${dayLabel(d(-2))}`);

    // A range that reaches past today: the closing is today's, never a later day's.
    const ahead = sumFigs([...accountRows(L, mine, d(-3), d(3)).values()]);
    expect(ahead.closing_balance).toBe(sumFigs([...accountRows(L, mine, d(-3), d(0)).values()]).closing_balance);
    expect(await summary(request, owner, [dateF(d(-3), d(3)), accF(ids)])).toEqual(ahead);
    await openReport(page, L, reportUrl({ g: "account", from: d(-3), to: d(3), acc: ids }));
    await expect.poll(() => readTiles(page)).toEqual(expectedTiles(ahead, d(-3), d(3)));
    expect((await readTiles(page))[3].caption).toBe(`on ${dayLabel(d(0))}`);

    // A range wholly after today: both balances stand where today closes, nothing moved.
    const future = await summary(request, owner, [dateF(d(1), d(3)), accF(ids)]);
    const todayClose = sumFigs([...accountRows(L, mine, d(0), d(0)).values()]).closing_balance;
    expect(future).toEqual({ ...zeroFig(), opening_balance: todayClose, closing_balance: todayClose });

    // In Bahasa: the same figures, the tile says "pada awal <first day>" and the closing "per <last day>".
    await openReport(page, L, reportUrl({ g: "account", from, to, acc: ids }), "id");
    await expect(page.getByRole("heading", { name: "Analitik" })).toBeVisible();
    await expect(page.getByText("Angka penjualan, biaya, stok, dan keuangan untuk periode yang Anda pilih.")).toBeVisible();
    await expect.poll(() => readTiles(page)).toEqual(expectedTiles(sum, from, to, "id"));
    const idTiles = await readTiles(page);
    expect(idTiles[0].caption).toBe(`pada awal ${dayLabel(from, "id")}`);
    expect(idTiles[3].caption).toBe(`per ${dayLabel(to, "id")}`);
    await expect(page.locator('[data-testid="metric-table"] thead tr').first().locator("th")).toHaveText(["Akun", "Arus kas"]);
    await expect(page.locator('[data-testid="metric-table"] thead tr').nth(1).locator("th")).toHaveText(FIELDS.map((f) => f.id));
    await expect(page.getByTestId("analytics-as-of")).toContainText("Angka per");
    // And back in English (the description changed too).
    await openReport(page, L, reportUrl({ g: "account", from, to, acc: ids }), "en");
    await expect(page.getByText("Sales, cost, stock and money figures for the period you pick.")).toBeVisible();
    await expect.poll(() => readTiles(page)).toEqual(expectedTiles(sum, from, to, "en"));
  });

  test("3. by day: each day opens on the previous day's close; days after today are all zero; the account filter (picker) narrows the numbers, never the days; a week/month is cut to the range", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const mine: AccKey[] = ["kas", "bca", "lama"];
    const ids = mine.map((k) => L.acc[k].id);
    const from = d(-7);
    const to = d(2);
    const days = periodKeys("daily", from, to); // oldest first
    expect(days.length).toBe(10);

    const fig = (accs: AccKey[], key: string) => periodFig(L, accs, "daily", key, from, to);
    for (let i = 1; i < days.length; i++) {
      if (days[i] > d(0)) {
        expect(isZero(fig(mine, days[i])), `${days[i]} is after today: all zero`).toBe(true);
        continue;
      }
      expect(fig(mine, days[i]).opening_balance, `${days[i]} opens on ${days[i - 1]}'s close`).toBe(
        fig(mine, days[i - 1]).closing_balance,
      );
    }
    // Over the wire, for the spec's accounts, and per day against /finance/report's day rows.
    const items = await byKey(request, owner, "daily", [dateF(from, to), accF(ids)], days);
    for (const k of days) expect(items[k], `day ${k}`).toEqual(fig(mine, k));
    const rep = await call<{ rows?: Array<{ period: string; openingBalance?: string; closingBalance?: string }> }>(
      request,
      owner,
      `${FIN}/GetFinanceReport`,
      { fromUnix: startUnix(from), toUnix: startUnix(nextDay(d(0))), accountIds: ids },
    );
    for (const r of rep.rows ?? []) {
      expect([Number(r.openingBalance ?? 0), Number(r.closingBalance ?? 0)], `/finance/report ${r.period}`).toEqual([
        items[r.period].opening_balance,
        items[r.period].closing_balance,
      ]);
    }
    expect((rep.rows ?? []).length).toBe(8);

    // The page: every day of the range, newest first, read off the screen.
    await openReport(page, L, reportUrl({ g: "daily", from, to, acc: ids }));
    const newest = [...days].reverse();
    await expectPage(
      page,
      expectedRows(newest.map((k) => ({ key: k, label: dayLabel(k), fig: fig(mine, k) }))),
      expectedTiles(sumFigs([...accountRows(L, mine, from, to).values()]), from, to),
      "daily, the spec's accounts",
    );

    // The account filter through the picker: no filter first (every account), then Kas picked.
    await openReport(page, L, reportUrl({ g: "daily", from, to }));
    await expect.poll(async () => (await readRows(page)).map((r) => r.key)).toEqual(newest);
    const combo = page.getByTestId("analytics-filters").getByRole("combobox", { name: "Account", exact: true });
    await expect(combo).toBeVisible();
    await combo.click();
    await combo.fill(L.acc.kas.name);
    await page.getByRole("option", { name: L.acc.kas.name }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get("acc")).toBe(L.acc.kas.id);
    await expect.poll(() => combo.inputValue()).toContain(L.acc.kas.name);
    await expectPage(
      page,
      expectedRows(newest.map((k) => ({ key: k, label: dayLabel(k), fig: fig(["kas"], k) }))),
      expectedTiles(accFig(L.moves.filter((x) => x.acc === "kas"), from, to), from, to),
      "daily, Kas picked",
    );

    // A week and a month that start before the range open at the range's first day, not their own.
    for (const g of ["weekly", "monthly"] as const) {
      const off = periodStart(g, d(-4)) === d(-4) ? -2 : -4;
      const rFrom = d(off);
      const keys = periodKeys(g, rFrom, d(0));
      const first = keys[0];
      expect(first < rFrom, `${g}: the oldest period starts before the range (${first} < ${rFrom})`).toBe(true);
      const own = sumFigs(mine.map((a) => accFig(L.moves.filter((x) => x.acc === a), first, d(0)))).opening_balance;
      const cut = periodFig(L, mine, g, first, rFrom, d(0));
      expect(cut.opening_balance, `${g}: the check tells the two apart`).not.toBe(own);
      const it = await byKey(request, owner, g, [dateF(rFrom, d(0)), accF(ids)], keys);
      for (const k of keys) expect(it[k], `${g} ${k}`).toEqual(periodFig(L, mine, g, k, rFrom, d(0)));
      await openReport(page, L, reportUrl({ g, from: rFrom, to: d(0), acc: ids }));
      await expect
        .poll(async () => {
          const rows = await readRows(page);
          return rows.map((r) => [r.key, r.cells[0]]);
        })
        .toEqual([...keys].reverse().map((k) => [k, money(periodFig(L, mine, g, k, rFrom, d(0)).opening_balance)]));
    }
    // A month that starts after today is all zero.
    const nextMonth = dayKey(new Date(T().getFullYear(), T().getMonth() + 1, 1));
    const mItems = await byKey(request, owner, "monthly", [dateF(d(0), nextMonth), accF(ids)], [periodStart("monthly", d(0)), nextMonth]);
    expect(mItems[nextMonth], "next month: all zero").toEqual(zeroFig());
    // A year is cut to the range the same way: over the week, the year(s) add up to the range's headline.
    const yKeys = periodKeys("yearly", from, d(0));
    const yItems = await byKey(request, owner, "yearly", [dateF(from, d(0)), accF(ids)], yKeys);
    for (const k of yKeys) expect(yItems[k], `yearly ${k}`).toEqual(periodFig(L, mine, "yearly", k, from, d(0)));
    if (yKeys.length === 1) {
      expect(yItems[yKeys[0]], "one year: the range's headline").toEqual(await summary(request, owner, [dateF(from, d(0)), accF(ids)]));
    }
  });

  test("4. a transfer between two accounts: both legs show; in the summary of both accounts money in and money out both carry it", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const two = [L.acc.kas.id, L.acc.bca.id];
    const day = d(-5);
    const items = await byKey(request, owner, "account", [dateF(day, day), accF(two)], two);
    expect(items[L.acc.kas.id]).toMatchObject({ transfers_out: 30_000, transfers_in: 0, capital_in: 50_000, money_out: 30_000 });
    expect(items[L.acc.bca.id]).toMatchObject({ transfers_in: 30_000, transfers_out: 0, money_in: 30_000, money_out: 0 });
    const both = await summary(request, owner, [dateF(day, day), accF(two)]);
    expect(both).toEqual({
      ...zeroFig(),
      opening_balance: 100_000,
      money_in: 80_000,
      money_out: 30_000,
      closing_balance: 150_000,
      transfers_in: 30_000,
      transfers_out: 30_000,
      capital_in: 50_000,
    });

    await openReport(page, L, reportUrl({ g: "account", from: day, to: day, acc: two }));
    const order = rank(new Map(Object.entries(items)), "opening_balance", "desc");
    const nameOf = new Map([[L.acc.kas.id, L.acc.kas.name], [L.acc.bca.id, L.acc.bca.name]]);
    await expectPage(
      page,
      expectedRows(order.map((id) => ({ key: id, label: nameOf.get(id)!, fig: items[id] }))),
      expectedTiles(both, day, day),
      "the transfer day",
    );
    const tiles = await readTiles(page);
    expect(tiles.find((t) => t.label === "Transfers in")?.value).toBe(money(30_000));
    expect(tiles.find((t) => t.label === "Transfers out")?.value).toBe(money(30_000));
  });

  test("5. scope: switching the active warehouse changes nothing; Owner and Admin read it, a cashier is refused and not routed", async ({
    page,
    request,
    browser,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const mine: AccKey[] = ["kas", "bca", "lama"];
    const ids = mine.map((k) => L.acc[k].id);
    const from = d(-7);
    const to = d(0);
    const filters = [dateF(from, to), accF(ids)];

    // Over the wire: the same answer with the spec's warehouse, MAIN, or no header at all.
    const inW = await finData(request, owner, "account", filters, ids, L.warehouseId);
    const inMain = await finData(request, owner, "account", filters, ids, L.mainWarehouseId);
    const none = await finData(request, owner, "account", filters, ids);
    expect(inMain.items).toEqual(inW.items);
    expect(none.items).toEqual(inW.items);
    expect(await summary(request, owner, filters, L.mainWarehouseId)).toEqual(await summary(request, owner, filters, L.warehouseId));

    // On the page: switch the active warehouse with the TopBar picker; the figures stay.
    const calls = recordFinanceCalls(page);
    const oracle = accountRows(L, mine, from, to);
    const nameOf = new Map(mine.map((k) => [L.acc[k].id, L.acc[k].name]));
    const rowsWant = expectedRows(
      rank(oracle, "opening_balance", "desc").map((id) => ({ key: id, label: nameOf.get(id)!, fig: oracle.get(id)! })),
    );
    const tilesWant = expectedTiles(sumFigs([...oracle.values()]), from, to);
    await openReport(page, L, reportUrl({ g: "account", from, to, acc: ids }));
    await expectPage(page, rowsWant, tilesWant, `in ${L.m}'s warehouse`);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.wh === L.warehouseId), "the page asked with the spec's warehouse").toBe(true);
    calls.length = 0;
    const trigger = page.getByRole("button", { name: new RegExp(`FA${L.m}`) }).first();
    await trigger.click();
    const picker = page.getByRole("dialog");
    await expect(picker).toBeVisible();
    await picker.getByRole("textbox").fill("MAIN");
    await picker.getByText(/^MAIN · /).click();
    await expect(picker).toBeHidden();
    await expect.poll(() => calls.filter((c) => c.wh === L.mainWarehouseId).length, { message: "refetched with MAIN" }).toBeGreaterThan(0);
    await expectPage(page, rowsWant, tilesWant, "after switching to MAIN");
    expect(calls.every((c) => c.wh === L.mainWarehouseId)).toBe(true);

    const baseURL = test.info().project.use.baseURL as string;
    // Admin (PHARMACIST): reads the same.
    {
      const t = await loginTokens(request, L.admin.email);
      const ctx = await browser.newContext({ baseURL, storageState: storageFor(baseURL, t.access, t.refresh, L.warehouseId) });
      try {
        const p = await ctx.newPage();
        const errors = watchConsole(p);
        await p.goto(reportUrl({ g: "account", from, to, acc: ids }));
        await expect(p.getByTestId("analytics-shape")).toBeVisible();
        await expectPage(p, rowsWant, tilesWant, "Admin");
        expect(errors).toEqual([]);
        expect(await summary(request, t.access, filters)).toEqual(sumFigs([...oracle.values()]));
      } finally {
        await ctx.close();
      }
    }
    // Cashier: the RPCs refuse, the page is not routed and asks nothing.
    {
      const t = await loginTokens(request, L.cashier.email);
      for (const [proc, body] of [
        [`${FAN}/MetricData`, { groupBy: "GROUP_TYPE_SUMMARY", filters, metricIds: [METRIC] }],
        [`${FAN}/MetricData`, { groupBy: "GROUP_TYPE_ACCOUNT", filters, metricIds: [METRIC], keys: { ids: { ids } } }],
        [
          `${FAN}/MetricSearch`,
          {
            groupBy: "GROUP_TYPE_ACCOUNT",
            filters,
            sort: { metricId: METRIC, field: "closing_balance", sortType: "SORT_TYPE_DESC" },
            page: { offset: 0, limit: 5 },
          },
        ],
      ] as const) {
        const r = await rpc(request, t.access, proc, body, L.warehouseId);
        expect(r.code, `cashier ${proc}`).toBe("permission_denied");
      }
      const anon = await rpc(request, null, `${FAN}/MetricData`, { groupBy: "GROUP_TYPE_SUMMARY", filters, metricIds: [METRIC] });
      expect(anon.code, "no token").toBe("unauthenticated");

      const ctx = await browser.newContext({ baseURL, storageState: storageFor(baseURL, t.access, t.refresh, L.warehouseId) });
      try {
        const p = await ctx.newPage();
        const cc = recordFinanceCalls(p);
        await p.goto("/");
        const rail = p.getByRole("complementary");
        await expect(rail.getByRole("link", { name: "My performance" })).toBeVisible();
        await expect(p.getByRole("link", { name: "Analytics", exact: true })).toHaveCount(0);
        await p.goto(reportUrl({ g: "account", from, to, acc: ids }));
        await expect(p.getByText("Access denied: requires a different role.")).toBeVisible();
        await expect(p.getByTestId("analytics-shape")).toHaveCount(0);
        await p.waitForLoadState("networkidle");
        expect(cc, "the cashier's page asks the finance metric nothing").toEqual([]);
      } finally {
        await ctx.close();
      }
    }
  });

  test("6. as of: a money event shows once Keuangan posts it, and every read before that says so; a hand-made move shows at once", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const kas = L.acc.kas.id;
    const tk = d(0);
    const filters = [dateF(tk, tk), accF([kas])];
    const kasFig = () => accFig(L.moves.filter((x) => x.acc === "kas"), tk, tk);
    expect(await summary(request, owner, filters)).toEqual(kasFig());

    /**
     * Read until the figure includes the event; every read must be honest about it: posted -> as of is after the event
     * was made (lo = just before the RPC that made it), not posted -> as of is not after it (hi = just after that RPC).
     */
    const followEvent = async (what: string, lo: number, hi: number, included: (f: Fig) => boolean) => {
      const reads: Array<{ inc: boolean; asOf: number }> = [];
      const t0 = Date.now();
      for (;;) {
        const r = await finData(request, owner, "summary", filters);
        expect(r.code).toBe("ok");
        const inc = included(r.summary!);
        reads.push({ inc, asOf: r.asOf });
        if (inc) {
          expect(r.asOf, `${what}: once posted, as of is after it`).toBeGreaterThanOrEqual(lo - 1);
          expect(r.asOf).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1);
          break;
        }
        expect(r.asOf, `${what}: not posted yet, so as of is not after it`).toBeLessThanOrEqual(hi + 1);
        expect(Date.now() - t0, `${what}: posted within 20 s`).toBeLessThan(20_000);
        await new Promise((res) => setTimeout(res, 40));
      }
      test.info().annotations.push({ type: `${what}: reads before it was posted`, description: String(reads.filter((x) => !x.inc).length) });
    };

    // A cash sale: Sales in catches up when the finance fold applies sale_completed.
    const base = await summary(request, owner, filters);
    const nowSec = () => Math.floor(Date.now() / 1000);
    let lo = nowSec();
    const sale = await sell(request, L.cashier.token, L.warehouseId, [{ product: L.products.P1, qty: 1 }], {
      payment: "PAYMENT_SOURCE_CASH",
    });
    await followEvent("sale_completed", lo, nowSec(), (f) => f.sales_in === base.sales_in + 20_000);
    L.moves.push({ acc: "kas", at: sale.completedAt, day: dayOfUnix(sale.completedAt), kind: "SALE", amount: 20_000 });

    // Its refund: sale_refunded.
    lo = nowSec();
    const refundedAt = await refund(request, owner, sale.id, true);
    await followEvent("sale_refunded", lo, nowSec(), (f) => f.refunds_out === base.refunds_out + 20_000);
    L.moves.push({ acc: "kas", at: refundedAt, day: dayOfUnix(refundedAt), kind: "SALE_REFUND", amount: -20_000 });

    // A supplier paid from Kas now: supplier_payment_recorded.
    const paidAt = nowSec();
    await call(request, owner, "purchasing_iface.v1.PurchasePaymentService/PayPurchase", {
      purchaseOrderId: L.po2.id,
      amount: L.po2.total,
      accountId: kas,
    });
    await followEvent("supplier_payment_recorded", paidAt, nowSec(), (f) => f.supplier_payments_out === base.supplier_payments_out + L.po2.total);
    L.moves.push({ acc: "kas", at: paidAt, day: tk, kind: "SUPPLIER_PAYMENT", amount: -L.po2.total });
    expect(await summary(request, owner, filters)).toEqual(kasFig());

    // Hand-made moves are in the ledger the moment the RPC returns: read once, no waiting.
    await call(request, owner, `${FIN}/RecordCapital`, { accountId: kas, direction: "CAPITAL_DIRECTION_IN", amount: 3_000, note: "fa 6" });
    L.moves.push({ acc: "kas", at: Math.floor(Date.now() / 1000), day: tk, kind: "CAPITAL", amount: 3_000 });
    expect(await summary(request, owner, filters), "capital shows at once").toEqual(kasFig());
    await call(request, owner, `${FIN}/TransferFunds`, { fromAccountId: kas, toAccountId: L.acc.bca.id, amount: 2_000, note: "fa 6" });
    const now = Math.floor(Date.now() / 1000);
    L.moves.push({ acc: "kas", at: now, day: tk, kind: "TRANSFER", amount: -2_000 });
    L.moves.push({ acc: "bca", at: now, day: tk, kind: "TRANSFER", amount: 2_000 });
    expect(await summary(request, owner, filters), "a transfer shows at once").toEqual(kasFig());
    const book = await balanceOf(request, owner, kas);
    await call(request, owner, `${FIN}/ReconcileAccount`, { accountId: kas, actualBalance: book + 500, note: "fa 6 count" });
    L.moves.push({ acc: "kas", at: Math.floor(Date.now() / 1000), day: tk, kind: "ADJUSTMENT", amount: 500 });
    const r = await finData(request, owner, "summary", filters);
    expect(r.summary, "a reconcile shows at once").toEqual(kasFig());
    expect(Math.floor(Date.now() / 1000) - r.asOf, "nothing waiting: as of is now").toBeLessThanOrEqual(3);

    // On the page: the figures above and the "Figures as of" line = the as of the page was answered with.
    const asOfs: number[] = [];
    page.on("response", async (res: Response) => {
      if (!/FinanceAnalyticService\/MetricData$/.test(res.url())) return;
      try {
        asOfs.push(Number(((await res.json()) as { asOfUnix?: string }).asOfUnix ?? 0));
      } catch {
        /* not json */
      }
    });
    const before = Math.floor(Date.now() / 1000);
    await openReport(page, L, reportUrl({ g: "account", from: tk, to: tk, acc: [kas] }));
    await expect.poll(() => readTiles(page)).toEqual(expectedTiles(kasFig(), tk, tk));
    await expect.poll(() => asOfs.length).toBeGreaterThan(0);
    const fmt = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
    const shown = norm(await page.getByTestId("analytics-as-of").innerText());
    const candidates = new Set(asOfs.map((s) => `Figures as of ${norm(fmt.format(new Date(s * 1000)))}`));
    expect(candidates.has(shown), `"${shown}" is one of the page's answers ${[...candidates].join(" | ")}`).toBe(true);
    expect(Math.min(...asOfs), "the page's as of is after every move above").toBeGreaterThanOrEqual(before - 2);
  });

  test("7. rows only for an account with a balance or a movement (an archived one at 0 with none is no row); sort by any field, the key DESC on a tie; has_next paging, no total", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const four: AccKey[] = ["kas", "bca", "lama", "arsip"];
    const ids = four.map((k) => L.acc[k].id);

    // Lama (archived) moved in the week, so it is a row there; over the last 3 days it sat at 0: no row, like Arsip.
    for (const [from, want] of [
      [d(-7), ["kas", "bca", "lama"]],
      [d(-3), ["kas", "bca"]],
    ] as Array<[string, AccKey[]]>) {
      const oracle = accountRows(L, four, from, d(0));
      expect([...oracle.keys()].sort(), `oracle rows from ${from}`).toEqual(want.map((k) => L.acc[k].id).sort());
      const keys = await allKeys(request, owner, "account", [dateF(from, d(0)), accF(ids)], "closing_balance", "desc", 25);
      expect([...keys.keys].sort(), `searched rows from ${from}`).toEqual(want.map((k) => L.acc[k].id).sort());
      const items = await byKey(request, owner, "account", [dateF(from, d(0)), accF(ids)], ids);
      expect(items[L.acc.arsip.id], "an asked key with nothing is all zero").toEqual(zeroFig());
    }

    // Every field, both ways, ranked like the oracle (Lama and BCA tie on many fields: the key DESC decides), paged
    // one row at a time: has_next until the last, no total anywhere.
    const from = d(-7);
    const to = d(0);
    const oracle = accountRows(L, four, from, to);
    for (const f of NAMES) {
      for (const dir of ["desc", "asc"] as const) {
        const paged = await allKeys(request, owner, "account", [dateF(from, to), accF(ids)], f, dir, 1);
        expect(paged.keys, `${f} ${dir}`).toEqual(rank(oracle, f, dir));
        expect(paged.pages).toBe(oracle.size);
      }
    }
    const ties = NAMES.filter((f) => new Set([...oracle.values()].map((x) => x[f])).size < oracle.size);
    expect(ties.length, "some fields tie (so key DESC is exercised)").toBeGreaterThan(3);

    // The whole shop, unfiltered, by money in: the backend's ranking = its own figures ranked (other specs' accounts).
    const shop = await allKeys(request, owner, "account", [dateF(from, to)], "money_in", "desc", 10);
    const figs = new Map<string, Fig>();
    for (let i = 0; i < shop.keys.length; i += 25) {
      const part = shop.keys.slice(i, i + 25);
      const it = await byKey(request, owner, "account", [dateF(from, to)], part);
      for (const k of part) figs.set(k, it[k]);
    }
    expect(shop.keys, "every account of the shop, by money in, key DESC on a tie").toEqual(rank(figs, "money_in", "desc"));

    // A time group sorted by a field ranks only the days that have something, never a day after today.
    const days = await allKeys(request, owner, "daily", [dateF(d(-7), d(2)), accF(ids)], "money_in", "desc", 25);
    const dayFigs = new Map(periodKeys("daily", d(-7), d(0)).map((k) => [k, periodFig(L, four, "daily", k, d(-7), d(2))]));
    expect(days.keys).toEqual(rank(dayFigs, "money_in", "desc"));
    expect(days.keys.some((k) => k > d(0)), "no day after today").toBe(false);

    // On the page: click a header, 2 rows a page, Next to the last row; "Showing a–b" with no total.
    const nameOf = new Map(four.map((k) => [L.acc[k].id, L.acc[k].name]));
    await openReport(page, L, reportUrl({ g: "account", from, to, acc: ids, n: 2 }));
    const header = page.getByRole("columnheader", { name: "Capital out" });
    await header.click();
    await expect(header).toHaveAttribute("aria-sort", "descending");
    await expect.poll(() => new URL(page.url()).searchParams.get("s")).toBe(`${METRIC}:capital_out:desc`);
    const order = rank(oracle, "capital_out", "desc");
    await expect.poll(async () => (await readRows(page)).map((r) => r.label)).toEqual(order.slice(0, 2).map((k) => nameOf.get(k)));
    const showing = page.locator("main").getByText(/^Showing \d+–\d+/);
    await expect(showing).toHaveText("Showing 1–2");
    const tiles = await readTiles(page);
    expect(tiles[0].label, "the sorted field's tile leads").toBe("Capital out");
    await page.locator("main").getByRole("button", { name: "Next", exact: true }).click();
    await expect.poll(async () => (await readRows(page)).map((r) => r.label)).toEqual(order.slice(2).map((k) => nameOf.get(k)));
    await expect(showing).toHaveText(`Showing 3–${order.length}`);
    await expect(page.locator("main").getByRole("button", { name: "Next", exact: true })).toBeDisabled();
    await header.click();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    const asc = rank(oracle, "capital_out", "asc");
    await expect.poll(async () => (await readRows(page)).map((r) => r.label)).toEqual(asc.slice(0, 2).map((k) => nameOf.get(k)));
  });

  test("8. the catalogue: the Rows select offers Account; the picker has a Finance category with Cash flow; Account drops what it cannot read", async ({
    page,
    request,
  }) => {
    const L = await ledger(request);
    await openReport(page, L, `/analytics?g=daily&m=metrics/sales&r=${d(-7)}..${d(0)}`);
    const rows = page.getByRole("combobox", { name: "Rows", exact: true });
    await rows.click();
    await expect(page.getByRole("option")).toHaveText(["Day", "Week", "Month", "Year", /^(Product|Medicine)$/, "Cashier", "Customer", "Account"]);
    await page.keyboard.press("Escape");

    // Cash flow beside Sales by day: the filter bar keeps only the date (no shared entity filter).
    await page.getByTestId("analytics-add-metric").click();
    const menu = page.getByTestId("analytics-metric-menu");
    await expect(menu).toBeVisible();
    await expect(menu.locator("button[aria-pressed]")).toHaveText(["Sales", "Stock", "Finance"]);
    await menu.getByRole("button", { name: "Finance", exact: true }).click();
    const item = menu.getByTestId(`analytics-metric-${METRIC.replaceAll("/", "-")}`);
    await expect(item).toContainText("Cash flow");
    await item.click();
    await menu.getByRole("button", { name: "Done", exact: true }).click();
    await expect(menu).toBeHidden();
    await expect.poll(() => new URL(page.url()).searchParams.get("m")).toBe(`metrics/sales,${METRIC}`);
    await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(6 + 14);
    await expect(page.getByTestId("analytics-filters").getByRole("combobox").filter({ visible: true })).toHaveCount(0);

    // Account: Sales can't be split into accounts and goes, Cash flow stays; the Account filter appears.
    await rows.click();
    await page.getByRole("option", { name: "Account", exact: true }).click();
    await expect(page.getByText("Removed Sales", { exact: true })).toBeVisible();
    await expect(page.getByText("It can't be split into accounts.", { exact: true })).toBeVisible();
    await expect.poll(() => Object.fromEntries(new URL(page.url()).searchParams.entries())).toEqual({
      g: "account",
      m: METRIC,
      r: `${d(-7)}..${d(0)}`,
    });
    await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(14);
    await expect(page.getByTestId("analytics-filters").getByRole("combobox", { name: "Account", exact: true })).toBeVisible();
    await expect(page.getByTestId("analytics-rows-line")).toHaveText(
      "Rows are the accounts with Cash flow in the range, by Opening balance, largest first.",
    );

    // The picker greys the sales metrics on Account, with the reason.
    await page.getByTestId("analytics-add-metric").click();
    await menu.getByRole("button", { name: "Sales", exact: true }).click();
    await expect(menu.getByRole("checkbox", { name: /^Sales( |$)/ })).toBeDisabled();
    await expect(menu.getByTestId("analytics-metric-metrics-sales")).toContainText("Can't be split into accounts");
    await menu.getByRole("button", { name: "Done", exact: true }).click();

    // A screenshot of the 14-tile headline (a design note for the owner), and how far down a phone finds the table.
    await page.screenshot({ path: test.info().outputPath("cash-flow-by-account.png"), fullPage: true });
    // On a 390x844 phone the 14 tiles sit two a row (7 rows), the headline is under one screen tall and the page does not
    // scroll sideways, in English and in Bahasa (the owner's decision 2026-12-11; it was one a row, 1316 px = 1.6 screens).
    await page.setViewportSize({ width: 390, height: 844 });
    for (const lang of ["en", "id"] as const) {
      await page.evaluate((l) => localStorage.setItem("justmart_lang", l), lang);
      await page.reload();
      await expect(page.getByTestId("analytics-headline").locator("dl")).toHaveCount(14);
      await expect(page.getByTestId("analytics-headline").locator("dt").first()).toHaveText(lang === "en" ? "Opening balance" : "Saldo awal");
      await expect
        .poll(async () => (await readTiles(page)).filter((t) => t.value === "—" || t.value === "").length, { timeout: 15_000 })
        .toBe(0);
      const geo = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="analytics-headline"]')!;
        const main = document.querySelector("main")!;
        const r = root.getBoundingClientRect();
        return {
          height: r.height,
          tiles: Array.from(root.children).map((t) => {
            const b = t.getBoundingClientRect();
            return { x: Math.round(b.left - r.left), y: Math.round(b.top - r.top), w: b.width };
          }),
          doc: document.documentElement.scrollWidth,
          vw: document.documentElement.clientWidth,
          main: main.scrollWidth,
          mainClient: main.clientWidth,
          // Each value (t_c7578b21): its font, title, text, printed lines (by glyph tops) and how far it runs past its box.
          values: Array.from(root.querySelectorAll("dl")).map((dl) => {
            const dd = dl.children[1] as HTMLElement;
            const db = dd.getBoundingClientRect();
            let lines = 0;
            let lastTop: number | null = null;
            let past = 0;
            const tw = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT);
            for (let n = tw.nextNode(); n; n = tw.nextNode()) {
              const s = n.textContent ?? "";
              for (let i = 0; i < s.length; i++) {
                if (/\s/.test(s[i])) continue;
                const rg = document.createRange();
                rg.setStart(n, i);
                rg.setEnd(n, i + 1);
                const rc = rg.getBoundingClientRect();
                if (lastTop === null || Math.abs(rc.top - lastTop) > 2) lines++;
                lastTop = rc.top;
                past = Math.max(past, db.left - rc.left, rc.right - db.right);
              }
            }
            return {
              text: dd.textContent ?? "",
              title: dd.getAttribute("title"),
              font: parseFloat(getComputedStyle(dd).fontSize),
              lines,
              past: Math.round(past * 10) / 10,
            };
          }),
        };
      });
      const offRule = geo.values.filter((v) => v.lines !== 1 || v.font < 12 || v.title !== v.text || v.past > 0.5);
      expect(offRule, `${lang}: every value whole on ONE line inside its tile, >= 12 px, titled with the figure`).toEqual([]);
      const perRow = [...new Set(geo.tiles.map((t) => t.y))].map((y) => geo.tiles.filter((t) => t.y === y).length);
      expect(perRow, `${lang}: tiles per row ${JSON.stringify(geo.tiles)}`).toEqual([2, 2, 2, 2, 2, 2, 2]);
      expect(geo.height, `${lang}: the headline is under one screen tall`).toBeLessThan(844);
      expect(geo.doc, `${lang}: document scrollWidth ${JSON.stringify(geo)}`).toBeLessThanOrEqual(geo.vw);
      expect(geo.main, `${lang}: <main> scrollWidth ${JSON.stringify(geo)}`).toBeLessThanOrEqual(geo.mainClient);
      test.info().annotations.push({
        type: `phone 390px: the Cash flow headline (${lang})`,
        description: `14 tiles, 2 a row, ${Math.round(geo.height)} px tall (${(geo.height / 844).toFixed(2)} screens) before the table`,
      });
      await page.screenshot({ path: test.info().outputPath(`cash-flow-phone-${lang}.png`) });
    }
  });

  test("9. the contract refuses what the metric does not declare (InvalidArgument)", async ({ request }) => {
    const L = await ledger(request);
    const owner = await ownerToken(request);
    const range = dateF(d(-7), d(0));
    const sort = { metricId: METRIC, field: "closing_balance", sortType: "SORT_TYPE_DESC" };
    const cases: Array<[string, string, unknown]> = [
      ["no date range", "MetricData", { groupBy: "GROUP_TYPE_SUMMARY", filters: [], metricIds: [METRIC] }],
      ["a cashier filter", "MetricData", { groupBy: "GROUP_TYPE_SUMMARY", filters: [range, { userFilter: { userId: L.acc.kas.id } }], metricIds: [METRIC] }],
      ["an empty account filter", "MetricData", { groupBy: "GROUP_TYPE_SUMMARY", filters: [range, { accountFilter: { accountIds: [] } }], metricIds: [METRIC] }],
      ["a non-uuid account", "MetricData", { groupBy: "GROUP_TYPE_SUMMARY", filters: [range, accF(["kas"])], metricIds: [METRIC] }],
      ["by product", "MetricData", { groupBy: "GROUP_TYPE_PRODUCT", filters: [range], metricIds: [METRIC], keys: { ids: { ids: [L.acc.kas.id] } } }],
      ["account keys given as days", "MetricData", { groupBy: "GROUP_TYPE_ACCOUNT", filters: [range], metricIds: [METRIC], keys: { days: { days: [d(0)] } } }],
      ["a sales metric", "MetricData", { groupBy: "GROUP_TYPE_SUMMARY", filters: [range], metricIds: ["metrics/sales"] }],
      ["a search by SUMMARY", "MetricSearch", { groupBy: "GROUP_TYPE_SUMMARY", filters: [range], sort, page: { offset: 0, limit: 5 } }],
      ["an unknown field", "MetricSearch", { groupBy: "GROUP_TYPE_ACCOUNT", filters: [range], sort: { ...sort, field: "balance" }, page: { offset: 0, limit: 5 } }],
      ["a search by cashier", "MetricSearch", { groupBy: "GROUP_TYPE_USER", filters: [range], sort, page: { offset: 0, limit: 5 } }],
    ];
    for (const [what, method, body] of cases) {
      const r = await rpc(request, owner, `${FAN}/${method}`, body);
      expect(r.code, `${what}: ${r.message}`).toBe("invalid_argument");
    }
  });
});
