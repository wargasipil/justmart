import fs from "node:fs";
import path from "node:path";

import type { APIRequestContext } from "@playwright/test";

import { expect, OWNER, test } from "./_helpers";

// Shared by the sale-report specs (Analytics revamp: the SALE metrics served from the event-fed daily report
// tables). Everything goes over Connect JSON against the real binary: there is no analytics screen yet.
//
// Every test builds its own WAREHOUSE (the metrics are scoped to the caller's active warehouse, sent as
// X-Warehouse-Id), so its figures are exact whatever else the database holds.

export const SALE_ANALYTIC = "pos_iface.v1.SaleAnalyticService";
export const SALES = "metrics/sales";
export const ITEMS = "metrics/sales/items";

export const SALES_FIELDS = ["revenue", "cogs", "profit", "salesCount", "serviceFee", "discount"] as const;
export const ITEM_FIELDS = ["itemRevenue", "cogs", "grossProfit", "qtySold"] as const;
export const REFUNDS = "metrics/sales/refunds";
export const REFUND_FIELDS = ["refundCount", "refundAmount", "restockedCount"] as const;

/** The fields of a MetricData oneof case (salesByKey, salesItemsSummary, salesRefundsByKey, ...). */
export function fieldsOfCase(c: string): readonly string[] {
  if (c.startsWith("salesRefunds")) return REFUND_FIELDS;
  if (c.startsWith("salesItems")) return ITEM_FIELDS;
  return SALES_FIELDS;
}

/** The fields of a metric id. */
export function fieldsOfMetric(metric: string): readonly string[] {
  if (metric === REFUNDS) return REFUND_FIELDS;
  if (metric === ITEMS) return ITEM_FIELDS;
  return SALES_FIELDS;
}
export type Figures = Record<string, number>;

// ---- transport ----------------------------------------------------------------------------------

export type Rpc = { status: number; code: string; message: string; body: Record<string, unknown> };

export async function rpc(
  request: APIRequestContext,
  token: string | null,
  proc: string,
  body: unknown,
  warehouseId?: string,
): Promise<Rpc> {
  const res = await request.post(`/api/${proc}`, {
    data: body,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(warehouseId ? { "X-Warehouse-Id": warehouseId } : {}),
    },
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { raw: text };
  }
  return {
    status: res.status(),
    code: res.ok() ? "ok" : String(parsed.code ?? `http_${res.status()}`),
    message: String(parsed.message ?? ""),
    body: parsed,
  };
}

/** A call that must succeed: returns the body, fails the test naming the procedure otherwise. */
export async function call<T = Record<string, unknown>>(
  request: APIRequestContext,
  token: string,
  proc: string,
  body: unknown,
  warehouseId?: string,
): Promise<T> {
  const r = await rpc(request, token, proc, body, warehouseId);
  expect(r.code, `${proc}: ${r.message}`).toBe("ok");
  return r.body as T;
}

export async function login(request: APIRequestContext, email: string, password: string): Promise<string> {
  const r = await rpc(request, null, "user_iface.v1.AuthService/Login", { email, password });
  expect(r.code, `login ${email}: ${r.message}`).toBe("ok");
  const token = String(r.body.accessToken ?? "");
  expect(token, `login ${email} returns an access token`).not.toBe("");
  return token;
}

let ownerTokenCache: string | null = null;
/**
 * The owner's access token, read from the storage state global.setup just wrote (no extra Login): a failing test
 * restarts the worker and drops module state, and a re-login per failure trips the login limiter (5 per email).
 */
export async function ownerToken(request: APIRequestContext): Promise<string> {
  if (ownerTokenCache) return ownerTokenCache;
  const info = test.info();
  const state = info.project.use.storageState;
  if (typeof state === "string") {
    try {
      const file = path.resolve(path.dirname(info.config.configFile ?? "."), state);
      const json = JSON.parse(fs.readFileSync(file, "utf8")) as {
        origins?: Array<{ localStorage?: Array<{ name: string; value: string }> }>;
      };
      for (const origin of json.origins ?? []) {
        for (const item of origin.localStorage ?? []) {
          if (item.name === "justmart_access_token" && item.value) ownerTokenCache = item.value;
        }
      }
    } catch {
      // fall through to a real login
    }
  }
  ownerTokenCache ??= await login(request, OWNER.email, OWNER.password);
  return ownerTokenCache;
}

export async function me(request: APIRequestContext, token: string): Promise<string> {
  const r = await call<{ user?: { id?: string } }>(request, token, "user_iface.v1.AuthService/Me", {});
  const id = String(r.user?.id ?? "");
  expect(id, "Me returns the caller's id").not.toBe("");
  return id;
}

// ---- local calendar days (the server books a sale on its LOCAL day; this runs on the same machine) ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** Local midnight of the day holding d. */
export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}
export function today(): Date {
  return startOfDay(new Date());
}
/** YYYY-MM-DD of a local day. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function parseDay(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}
/** The Monday starting the week that holds d (a week runs Monday to Sunday). */
export function mondayOf(d: Date): Date {
  return addDays(startOfDay(d), -((d.getDay() + 6) % 7));
}
/** "YYYY-MM-DD HH:MM:SS" local wall-clock time on day at h:m. */
export function localStamp(day: Date, h: number, m: number, s = 0): string {
  return `${dayKey(day)} ${pad(h)}:${pad(m)}:${pad(s)}`;
}

// ---- request builders ---------------------------------------------------------------------------

export const range = (dateMin: string, dateMax: string) => ({ dateRangeFilter: { dateMin, dateMax } });
export const userF = (userId: string) => ({ userFilter: { userId } });
export const customerF = (customerId: string) => ({ customerFilter: { customerId } });
export const productF = (productId: string) => ({ productFilter: { productId } });
export const ids = (...v: string[]) => ({ ids: { ids: v } });
export const days = (...v: string[]) => ({ days: { days: v } });
export const TIME_GROUPS = ["GROUP_TYPE_DAILY", "GROUP_TYPE_WEEKLY", "GROUP_TYPE_MONTHLY", "GROUP_TYPE_YEARLY"];

// ---- reading the metrics --------------------------------------------------------------------------

function toFigures(raw: unknown, fields: readonly string[]): Figures {
  const o = (raw ?? {}) as Record<string, unknown>;
  const out: Figures = {};
  for (const f of fields) out[f] = Number(o[f] ?? 0);
  return out;
}

export type MetricAnswer = {
  /** The oneof case the server answered with, e.g. salesByKey / salesItemsSummary. */
  case: string;
  /** By-key answers: every key the server returned (all-zero rows included). */
  items?: Record<string, Figures>;
  summary?: Figures;
};

export type DataResult = { r: Rpc; answers: MetricAnswer[]; asOf: number };

export type DataQuery = { group: string; filters: unknown[]; keys?: unknown; metrics: string[] };

export async function metricData(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  q: DataQuery,
): Promise<DataResult> {
  const body: Record<string, unknown> = { groupBy: q.group, filters: q.filters, metricIds: q.metrics };
  if (q.keys !== undefined) body.keys = q.keys;
  const r = await rpc(request, token, `${SALE_ANALYTIC}/MetricData`, body, warehouseId);
  expect(r.code, `MetricData ${JSON.stringify(body)}: ${r.message}`).toBe("ok");
  const answers: MetricAnswer[] = [];
  for (const d of (r.body.metricDatas ?? []) as Array<Record<string, unknown>>) {
    const cases = Object.keys(d);
    expect(cases.length, `one oneof case per MetricData: ${JSON.stringify(d)}`).toBe(1);
    const c = cases[0];
    const fields = fieldsOfCase(c);
    if (c.endsWith("Summary")) {
      answers.push({ case: c, summary: toFigures(d[c], fields) });
    } else {
      const items: Record<string, Figures> = {};
      const raw = ((d[c] ?? {}) as { items?: Record<string, unknown> }).items ?? {};
      for (const [k, v] of Object.entries(raw)) items[k] = toFigures(v, fields);
      answers.push({ case: c, items });
    }
  }
  return { r, answers, asOf: Number(r.body.asOfUnix ?? 0) };
}

/** The headline of one metric over the filters. */
export async function summaryOf(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  metric: string,
  filters: unknown[],
): Promise<Figures> {
  const d = await metricData(request, token, warehouseId, { group: "GROUP_TYPE_SUMMARY", filters, metrics: [metric] });
  expect(d.answers[0].summary, `${metric} SUMMARY answers a summary`).toBeDefined();
  return d.answers[0].summary!;
}

/** One metric's rows for the given keys; asserts every asked key came back (never missing) and nothing else did. */
export async function rowsOf(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  metric: string,
  group: string,
  filters: unknown[],
  keys: string[],
): Promise<Record<string, Figures>> {
  const isTime = TIME_GROUPS.includes(group);
  const d = await metricData(request, token, warehouseId, {
    group,
    filters,
    keys: isTime ? days(...keys) : ids(...keys),
    metrics: [metric],
  });
  const items = d.answers[0].items;
  expect(items, `${metric} ${group} answers by key`).toBeDefined();
  expect(Object.keys(items!).sort(), `${metric} ${group}: every asked key comes back, and only those`).toEqual(
    [...keys].sort(),
  );
  return items!;
}

export type SearchQuery = {
  group: string;
  filters: unknown[];
  metric: string;
  field: string;
  sortType?: "SORT_TYPE_DESC" | "SORT_TYPE_ASC";
  offset?: number;
  limit?: number;
};

export async function metricSearch(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  q: SearchQuery,
): Promise<{ keys: string[]; hasNext: boolean; r: Rpc }> {
  const body = {
    groupBy: q.group,
    filters: q.filters,
    sort: { metricId: q.metric, field: q.field, sortType: q.sortType ?? "SORT_TYPE_DESC" },
    page: { offset: q.offset ?? 0, limit: q.limit ?? 25 },
  };
  const r = await rpc(request, token, `${SALE_ANALYTIC}/MetricSearch`, body, warehouseId);
  expect(r.code, `MetricSearch ${JSON.stringify(body)}: ${r.message}`).toBe("ok");
  const k = (r.body.keys ?? {}) as { ids?: { ids?: string[] }; days?: { days?: string[] } };
  if (TIME_GROUPS.includes(q.group)) {
    expect(k.ids, `${q.group} keys are days, not ids`).toBeUndefined();
  } else {
    expect(k.days, `${q.group} keys are ids, not days`).toBeUndefined();
  }
  const keys = TIME_GROUPS.includes(q.group) ? (k.days?.days ?? []) : (k.ids?.ids ?? []);
  return { keys, hasNext: Boolean(r.body.hasNext), r };
}

/** Every key of a search, page by page; returns the pages too. */
export async function allPages(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  q: SearchQuery,
): Promise<string[][]> {
  const pages: string[][] = [];
  const limit = q.limit ?? 25;
  for (let offset = 0; ; offset += limit) {
    const p = await metricSearch(request, token, warehouseId, { ...q, offset, limit });
    pages.push(p.keys);
    if (!p.hasNext) break;
    expect(p.keys.length, "a page announcing a next page is full").toBe(limit);
    expect(pages.length, "paging ends").toBeLessThan(100);
  }
  return pages;
}

export function sumFigures(rows: Figures[], fields: readonly string[]): Figures {
  const out: Figures = {};
  for (const f of fields) out[f] = rows.reduce((a, r) => a + (r[f] ?? 0), 0);
  return out;
}

export function zero(fields: readonly string[]): Figures {
  return Object.fromEntries(fields.map((f) => [f, 0]));
}

/** Expected Sales figures of a set of sales (sign -1 = taken back by a refund). */
export function salesFigures(parts: Array<{ sale: SaleRec; sign?: number }>): Figures {
  const out = zero(SALES_FIELDS);
  for (const { sale, sign = 1 } of parts) {
    out.revenue += sign * sale.total;
    out.cogs += sign * sale.cogs;
    out.profit += sign * (sale.total - sale.cogs);
    out.salesCount += sign;
    out.serviceFee += sign * sale.fee;
    out.discount += sign * sale.discount;
  }
  return out;
}

/** Expected Product sales figures of the lines of a product (or all products when productId is undefined). */
export function itemFigures(parts: Array<{ sale: SaleRec; sign?: number }>, productId?: string): Figures {
  const out = zero(ITEM_FIELDS);
  for (const { sale, sign = 1 } of parts) {
    for (const l of sale.lines) {
      if (productId !== undefined && l.productId !== productId) continue;
      out.itemRevenue += sign * l.lineTotal;
      out.cogs += sign * l.cogs;
      out.grossProfit += sign * (l.lineTotal - l.cogs);
      out.qtySold += sign * l.qty;
    }
  }
  return out;
}

// ---- seeding through the real RPCs --------------------------------------------------------------

export function marker(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 2).toString(36)}`.toUpperCase();
}

export async function createWarehouse(request: APIRequestContext, token: string, code: string, name: string) {
  const r = await call<{ warehouse: { id: string } }>(request, token, "warehouse_iface.v1.WarehouseService/CreateWarehouse", {
    code,
    name,
  });
  return r.warehouse.id;
}

export type ProductRec = { id: string; sku: string; name: string; price: number; cost: number };

/** A product selling at price, with a lot of qty units costing cost each in warehouseId. */
export async function createStockedProduct(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  sku: string,
  name: string,
  price: number,
  cost: number,
  qty = 100,
): Promise<ProductRec> {
  const p = await call<{ product: { id: string } }>(request, token, "inventory_iface.v1.ProductService/CreateProduct", {
    sku,
    name,
    unit: "pcs",
    unitPrice: String(price),
  });
  await addStock(request, token, warehouseId, p.product.id, `${sku}-B`, cost, qty);
  return { id: p.product.id, sku, name, price, cost };
}

export async function addStock(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  productId: string,
  batchNumber: string,
  cost: number,
  qty: number,
  expiryDate = "2099-12-31",
) {
  await call(
    request,
    token,
    "inventory_iface.v1.BatchService/CreateBatch",
    { productId, batchNumber, expiryDate, costPrice: String(cost), initialQuantity: String(qty) },
    warehouseId,
  );
}

export async function createCustomer(request: APIRequestContext, token: string, name: string): Promise<string> {
  const r = await call<{ customer: { id: string } }>(request, token, "customer_iface.v1.CustomerService/CreateCustomer", {
    name,
  });
  return r.customer.id;
}

/** A CASHIER with access to the warehouses; returns its id and a token. */
export async function createCashier(
  request: APIRequestContext,
  owner: string,
  m: string,
  warehouseIds: string[],
): Promise<{ id: string; token: string; email: string }> {
  const email = `sr-cashier-${m.toLowerCase()}@e2e.local`;
  const password = "Test1234!";
  const r = await call<{ user: { id: string } }>(request, owner, "user_iface.v1.UserService/CreateUser", {
    email,
    name: `SR Cashier ${m}`,
    password,
    role: "ROLE_CASHIER",
  });
  for (const wh of warehouseIds) {
    await call(request, owner, "warehouse_iface.v1.WarehouseService/GrantWarehouseAccess", {
      userId: r.user.id,
      warehouseId: wh,
      isDefault: false,
    });
  }
  return { id: r.user.id, token: await login(request, email, password), email };
}

export type SaleLine = { productId: string; qty: number; lineTotal: number; cogs: number };
export type SaleRec = {
  id: string;
  warehouseId: string;
  cashierId: string;
  customerId: string; // "" = walk-in
  total: number;
  fee: number;
  discount: number; // cart + every line
  cogs: number;
  completedAt: number; // unix seconds, as the server recorded it
  lines: SaleLine[];
};

type SaleJson = {
  id: string;
  total?: string;
  biayaJasa?: string;
  cartDiscount?: string;
  completedAt?: string;
  cashierUserId?: string;
  customerId?: string;
  status?: string;
  items?: Array<{ id: string; productId: string; baseQty?: number; lineTotal?: string; lineDiscount?: string }>;
};

export type SellOpts = {
  customerId?: string;
  fee?: number;
  cartDiscount?: number;
  /** FIXED discount on the line of this product. */
  lineDiscount?: { productId: string; amount: number };
  payment?: "PAYMENT_SOURCE_CASH" | "PAYMENT_SOURCE_NON_CASH";
};

/**
 * Sell lines through the till's RPCs (StartSale → AddItem → … → CompleteSale) as token's user in warehouseId. Costs
 * come from the products (one lot each, so a line's COGS is qty × that lot's cost).
 */
export async function sell(
  request: APIRequestContext,
  token: string,
  warehouseId: string,
  lines: Array<{ product: ProductRec; qty: number }>,
  opts: SellOpts = {},
): Promise<SaleRec> {
  const S = "pos_iface.v1.SaleService";
  let sale = (await call<{ sale: SaleJson }>(request, token, `${S}/StartSale`, {}, warehouseId)).sale;
  for (const l of lines) {
    sale = (
      await call<{ sale: SaleJson }>(
        request,
        token,
        `${S}/AddItem`,
        { saleId: sale.id, productId: l.product.id, qty: l.qty },
        warehouseId,
      )
    ).sale;
  }
  if (opts.customerId) {
    sale = (
      await call<{ sale: SaleJson }>(
        request,
        token,
        `${S}/SetSaleCustomer`,
        { saleId: sale.id, customerId: opts.customerId },
        warehouseId,
      )
    ).sale;
  }
  if (opts.lineDiscount) {
    const item = (sale.items ?? []).find((i) => i.productId === opts.lineDiscount!.productId);
    expect(item, "the discounted line is in the cart").toBeDefined();
    sale = (
      await call<{ sale: SaleJson }>(
        request,
        token,
        `${S}/SetLineDiscount`,
        { saleId: sale.id, itemId: item!.id, discountType: "FIXED", discountValue: String(opts.lineDiscount.amount) },
        warehouseId,
      )
    ).sale;
  }
  if (opts.cartDiscount) {
    sale = (
      await call<{ sale: SaleJson }>(
        request,
        token,
        `${S}/SetCartDiscount`,
        { saleId: sale.id, discountType: "FIXED", discountValue: String(opts.cartDiscount) },
        warehouseId,
      )
    ).sale;
  }
  if (opts.fee) {
    sale = (
      await call<{ sale: SaleJson }>(
        request,
        token,
        `${S}/SetServiceFee`,
        { saleId: sale.id, biayaJasa: String(opts.fee) },
        warehouseId,
      )
    ).sale;
  }
  sale = (
    await call<{ sale: SaleJson }>(
      request,
      token,
      `${S}/CompleteSale`,
      { saleId: sale.id, paymentSource: opts.payment ?? "PAYMENT_SOURCE_CASH", paidAmount: sale.total ?? "0" },
      warehouseId,
    )
  ).sale;
  expect(sale.status, "the sale completed").toBe("SALE_STATUS_COMPLETED");

  const byProduct = new Map(lines.map((l) => [l.product.id, l.product]));
  const recLines: SaleLine[] = (sale.items ?? []).map((i) => {
    const qty = Number(i.baseQty ?? 0);
    return {
      productId: i.productId,
      qty,
      lineTotal: Number(i.lineTotal ?? 0),
      cogs: qty * (byProduct.get(i.productId)?.cost ?? 0),
    };
  });
  const lineDiscounts = (sale.items ?? []).reduce((a, i) => a + Number(i.lineDiscount ?? 0), 0);
  return {
    id: sale.id,
    warehouseId,
    cashierId: String(sale.cashierUserId ?? ""),
    customerId: String(sale.customerId ?? ""),
    total: Number(sale.total ?? 0),
    fee: Number(sale.biayaJasa ?? 0),
    discount: Number(sale.cartDiscount ?? 0) + lineDiscounts,
    cogs: recLines.reduce((a, l) => a + l.cogs, 0),
    completedAt: Number(sale.completedAt ?? 0),
    lines: recLines,
  };
}

export async function refund(request: APIRequestContext, token: string, saleId: string, restock: boolean) {
  const r = await call<{ sale: SaleJson & { refundedAt?: string } }>(
    request,
    token,
    "pos_iface.v1.SaleService/RefundSale",
    { saleId, reason: "sale report e2e", restock },
  );
  expect(r.sale.status, "the sale is refunded").toBe("SALE_STATUS_REFUNDED");
  return Number(r.sale.refundedAt ?? 0);
}

export async function saleStatus(request: APIRequestContext, token: string, saleId: string): Promise<string> {
  const r = await call<{ sale: SaleJson }>(request, token, "pos_iface.v1.SaleService/GetSale", { id: saleId });
  return String(r.sale.status ?? "");
}

/** The figures as a readable line for an assertion message. */
export function show(f: Figures | undefined): string {
  return JSON.stringify(f ?? null);
}
