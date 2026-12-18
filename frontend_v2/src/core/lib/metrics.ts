import type { MessageInitShape } from "@bufbuild/protobuf";
import { createClient } from "@connectrpc/connect";

import { StockAnalyticService } from "@gen/inventory_iface/v1/stock_analytic_pb";
import { type FilterItemSchema, GroupType, type MetricKeys, type MetricKeysSchema, SortType } from "@gen/metric_iface/v1/metric_pb";
import { SaleAnalyticService } from "@gen/pos_iface/v1/sale_analytic_pb";

import { transport } from "./transport";

// The analytic metrics (CLAUDE.md "Analytics — metric framework") as the
// dashboards and the Analitik page read them: a headline (SUMMARY) over a
// range, the keys of a group ranked by one field (MetricSearch, paged with
// has_next, no total) and the figures of given keys (MetricData). Each
// service owns its metrics; one call asks one service. Figures come back as
// plain numbers by the field's camelCase name (revenue, salesCount, qtySold);
// a key the answer leaves out has no figures (an empty body), never zeros.
//
// No React here: the page hooks wrap these, the tests hand in fake clients.

export type Service = "sale" | "stock";
export type Group = "summary" | "daily" | "weekly" | "monthly" | "product" | "user";
export type Body = Record<string, number>;

export const METRIC = {
  sales: "metrics/sales",
  items: "metrics/sales/items",
  refunds: "metrics/sales/refunds",
  stock: "metrics/stock/ready",
} as const;

const SERVICE_OF: Record<string, Service> = {
  [METRIC.sales]: "sale",
  [METRIC.items]: "sale",
  [METRIC.refunds]: "sale",
  [METRIC.stock]: "stock",
};

// The entity filters each metric can be narrowed by (its supported_filters
// in the proto; the date range is every metric's). Sending a filter a metric
// does not support is refused by the server, so a request carries only what
// its metrics take (scopeFor): Sales and Refunds by cashier and customer,
// Product sales by product and cashier, Ready stock by product.
export type FilterKey = "user" | "product" | "customer";
export const SUPPORTED: Readonly<Record<string, readonly FilterKey[]>> = {
  [METRIC.sales]: ["user", "customer"],
  [METRIC.items]: ["product", "user"],
  [METRIC.refunds]: ["user", "customer"],
  [METRIC.stock]: ["product"],
};

const GROUP: Record<Group, GroupType> = {
  summary: GroupType.SUMMARY,
  daily: GroupType.DAILY,
  weekly: GroupType.WEEKLY,
  monthly: GroupType.MONTHLY,
  product: GroupType.PRODUCT,
  user: GroupType.USER,
};

// The server's ceiling on a search page and on a fill's keys (metric.MaxPage).
export const MAX_PAGE = 200;

type Filter = MessageInitShape<typeof FilterItemSchema>;
type Keys = MessageInitShape<typeof MetricKeysSchema>;

// The shape both services' clients share (their messages differ only in name).
export interface MetricClient {
  metricSearch(req: {
    groupBy: GroupType;
    filters: Filter[];
    sort: { metricId: string; field: string; sortType: SortType };
    page: { offset: number; limit: number };
  }): Promise<{ keys?: MetricKeys; hasNext: boolean }>;
  metricData(req: {
    groupBy: GroupType;
    filters: Filter[];
    keys?: Keys;
    metricIds: string[];
  }): Promise<{ metricDatas: { m: { case: string | undefined; value?: unknown } }[]; asOfUnix: bigint }>;
}

export type Clients = Record<Service, MetricClient>;

let live: Clients | undefined;
// The real clients, made on first use (tests never touch them).
function liveClients(): Clients {
  live ??= {
    sale: createClient(SaleAnalyticService, transport) as unknown as MetricClient,
    stock: createClient(StockAnalyticService, transport) as unknown as MetricClient,
  };
  return live;
}

// A range of local days, both ends included (YYYY-MM-DD), plus an optional
// cashier (the USER filter), product and customer.
export interface Scope {
  from: string;
  to: string;
  user?: string;
  product?: string;
  customer?: string;
}

export function wireFilters(s: Scope): Filter[] {
  const out: Filter[] = [{ f: { case: "dateRangeFilter", value: { dateMin: s.from, dateMax: s.to } } }];
  if (s.product) out.push({ f: { case: "productFilter", value: { productId: s.product } } });
  if (s.user) out.push({ f: { case: "userFilter", value: { userId: s.user } } });
  if (s.customer) out.push({ f: { case: "customerFilter", value: { customerId: s.customer } } });
  return out;
}

const FILTER_KEYS: readonly FilterKey[] = ["user", "product", "customer"];

// scopeFor is the scope a metric can take: the filters it does not support
// are left out (its figures then answer for everyone; see narrows).
export function scopeFor(metricId: string, s: Scope): Scope {
  const ok = SUPPORTED[metricId] ?? [];
  const out: Scope = { from: s.from, to: s.to };
  for (const k of FILTER_KEYS) if (s[k] && ok.includes(k)) out[k] = s[k];
  return out;
}

// narrows: every filter set on the scope applies to the metric, so its
// figures answer the question asked. A screen shows "—" (or nothing) for a
// metric that does not.
export const narrows = (metricId: string, s: Scope) => FILTER_KEYS.every((k) => !s[k] || (SUPPORTED[metricId] ?? []).includes(k));

const scopeKey = (s: Scope) => JSON.stringify([s.user ?? "", s.product ?? "", s.customer ?? ""]);

const isTime = (g: Group) => g === "daily" || g === "weekly" || g === "monthly";

function wireKeys(group: Group, keys: readonly string[]): Keys {
  return isTime(group) ? { k: { case: "days", value: { days: [...keys] } } } : { k: { case: "ids", value: { ids: [...keys] } } };
}

function keysOf(k: MetricKeys | undefined): string[] {
  if (k?.k.case === "days") return k.k.value.days;
  if (k?.k.case === "ids") return k.k.value.ids;
  return [];
}

// bodyOf reads every number field of a metric message (bigint or number).
export function bodyOf(message: unknown): Body {
  const out: Body = {};
  for (const [name, value] of Object.entries((message ?? {}) as Record<string, unknown>)) {
    if (typeof value === "bigint" || typeof value === "number") out[name] = Number(value);
  }
  return out;
}

function serviceOf(metricIds: readonly string[]): Service {
  const services = new Set(metricIds.map((id) => SERVICE_OF[id]));
  if (services.size !== 1 || services.has(undefined as unknown as Service)) {
    throw new Error(`metrics of one known service expected: ${metricIds.join(", ")}`);
  }
  return [...services][0]!;
}

function oldest(times: readonly bigint[]): number | undefined {
  const set = times.filter((t) => t > 0n);
  return set.length ? Number(set.reduce((a, b) => (b < a ? b : a))) : undefined;
}

export interface Headline {
  // metric id -> body
  summary: Record<string, Body>;
  asOfUnix?: number;
}

// loadSummary is every asked metric's headline over the scope, one call per
// service, all at once.
export async function loadSummary(metricIds: readonly string[], scope: Scope, clients: Clients = liveClients()): Promise<Headline> {
  // One call per service and per set of filters its metrics take.
  const groups = new Map<string, { service: Service; scope: Scope; ids: string[] }>();
  for (const id of metricIds) {
    const service = serviceOf([id]);
    const scoped = scopeFor(id, scope);
    const key = `${service}|${scopeKey(scoped)}`;
    const g = groups.get(key) ?? { service, scope: scoped, ids: [] };
    g.ids.push(id);
    groups.set(key, g);
  }
  const parts = await Promise.all(
    [...groups.values()].map(async ({ service, scope: scoped, ids }) => {
      const res = await clients[service].metricData({ groupBy: GroupType.SUMMARY, filters: wireFilters(scoped), metricIds: ids });
      return { ids, res };
    }),
  );
  const summary: Record<string, Body> = {};
  for (const { ids, res } of parts) ids.forEach((id, i) => (summary[id] = bodyOf(res.metricDatas[i]?.m.value)));
  return { summary, asOfUnix: oldest(parts.map((p) => p.res.asOfUnix)) };
}

export interface Rows {
  // metric id -> key -> body (every asked key present; {} = no figures)
  cells: Record<string, Record<string, Body>>;
  asOfUnix?: number;
}

// loadRows fills the given keys for metrics of ONE service, in chunks of
// MAX_PAGE keys (the server's limit), the chunks asked at once.
export async function loadRows(
  metricIds: readonly string[],
  group: Group,
  keys: readonly string[],
  scope: Scope,
  clients: Clients = liveClients(),
): Promise<Rows> {
  const cells: Rows["cells"] = Object.fromEntries(metricIds.map((id) => [id, {}]));
  if (keys.length === 0) return { cells };
  const client = clients[serviceOf(metricIds)];
  // One call per chunk of keys and per set of filters the metrics take.
  const sets = new Map<string, { scope: Scope; ids: string[] }>();
  for (const id of metricIds) {
    const scoped = scopeFor(id, scope);
    const key = scopeKey(scoped);
    const g = sets.get(key) ?? { scope: scoped, ids: [] };
    g.ids.push(id);
    sets.set(key, g);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < keys.length; i += MAX_PAGE) chunks.push(keys.slice(i, i + MAX_PAGE));
  const calls = [...sets.values()].flatMap((set) => chunks.map((chunk) => ({ set, chunk })));
  const answers = await Promise.all(
    calls.map(({ set, chunk }) =>
      client.metricData({ groupBy: GROUP[group], filters: wireFilters(set.scope), keys: wireKeys(group, chunk), metricIds: [...set.ids] }),
    ),
  );
  answers.forEach((res, c) => {
    const { set, chunk } = calls[c]!;
    set.ids.forEach((id, i) => {
      const value = res.metricDatas[i]?.m.value as { items?: Record<string, unknown> } | undefined;
      const items = value?.items ?? {};
      for (const key of chunk) cells[id]![key] = items[key] === undefined ? {} : bodyOf(items[key]);
    });
  });
  return { cells, asOfUnix: oldest(answers.map((a) => a.asOfUnix)) };
}

export interface Ranked {
  keys: string[];
  // more keys exist past `max` (the list was cut).
  truncated: boolean;
}

// searchKeys ranks the group's keys by one field, page after page (MAX_PAGE
// each) until there are no more or `max` keys are in.
export async function searchKeys(
  metricId: string,
  field: string,
  group: Group,
  scope: Scope,
  { desc = true, max = 1000 }: { desc?: boolean; max?: number } = {},
  clients: Clients = liveClients(),
): Promise<Ranked> {
  const client = clients[serviceOf([metricId])];
  const filters = wireFilters(scopeFor(metricId, scope));
  const keys: string[] = [];
  for (;;) {
    const limit = Math.min(MAX_PAGE, max - keys.length);
    const res = await client.metricSearch({
      groupBy: GROUP[group],
      filters,
      sort: { metricId, field, sortType: desc ? SortType.DESC : SortType.ASC },
      page: { offset: keys.length, limit },
    });
    const got = keysOf(res.keys);
    keys.push(...got);
    if (!res.hasNext || got.length === 0) return { keys, truncated: false };
    if (keys.length >= max) return { keys, truncated: true };
  }
}

// ── local days ────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => dayOf(utc(day) + n * DAY_MS);

// spanDays counts the days from `from` to `to`, both included (0 if reversed).
export function spanDays(from: string, to: string): number {
  const n = Math.round((utc(to) - utc(from)) / DAY_MS) + 1;
  return n > 0 ? n : 0;
}

// bucketOf is the period holding `day`, keyed by its first day (Monday weeks).
export function bucketOf(day: string, group: Group): string {
  if (group === "weekly") return addDays(day, -((new Date(utc(day)).getUTCDay() + 6) % 7));
  if (group === "monthly") return `${day.slice(0, 7)}-01`;
  return day;
}

// timeSpine lists every period the range touches, oldest first (quiet ones
// included); the first may start before `from`, as the server keys it.
export function timeSpine(from: string, to: string, group: Group): string[] {
  const out: string[] = [];
  for (let i = 0, n = spanDays(from, to); i < n; i++) {
    const b = bucketOf(addDays(from, i), group);
    if (out[out.length - 1] !== b) out.push(b);
  }
  return out;
}

// localDay is a moment's local calendar day: "2026-12-15".
export function localDay(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
