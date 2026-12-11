// THE METRIC PROVIDER — loading one report, in plain TypeScript with no React (CLAUDE.md "Analytics revamp", ported
// from warehouse_revamp's features/analytic/provider.ts):
//
//   headline   MetricData grouped by SUMMARY, one call per service, asked at once (it needs no keys). It equals the sum
//              of every row on every page, because it is the same metric over the same filters.
//   step 1     ONE MetricSearch, on the service that owns the sorted field: the page's keys, ranked, and whether another
//              page follows (limit + 1, no total). A time group sorted by its period asks no one: the browser lists the
//              periods itself (the time spine), quiet ones included.
//   onKeys     the page's keys the moment step 1 has them, so the rows' names start resolving beside step 2.
//   step 2     MetricData on EVERY service owning a chosen metric, in parallel, with the same keys and the same
//              filters. Filters narrow the numbers, never the keys; every asked key comes back for every metric.
//
// The page loads the headline and the rows as two queries (paging must not refetch the headline: Summary HARD RULE);
// `loadReport` is both at once, for any caller that wants one answer.

import type { MessageInitShape } from "@bufbuild/protobuf";

import { financeAnalyticClient, saleAnalyticClient, stockAnalyticClient } from "../clients";
import {
  type FilterItemSchema,
  type GroupType as PbGroupType,
  type MetricKeys,
  type MetricKeysSchema,
  SortType,
} from "../../gen/metric_iface/v1/metric_pb";
import {
  type AnalyticService,
  type MetricDef,
  PB_GROUP,
  type TableGroup,
  defsOf,
  isTimeGroup,
  metricById,
} from "./catalogue";
import { timeSpine } from "./period";

export type SortDirection = "asc" | "desc";

/** A table's ONE sort: a can_sort field of a chosen metric or, for a time group, the period itself. */
export type ReportSort =
  | { by: "key"; dir: SortDirection }
  | { by: "field"; metricId: string; field: string; dir: SortDirection };

/** A request's filters: local days, both inclusive, and the entity filters every chosen metric supports. */
export interface ReportFilters {
  from: string;
  to: string;
  product?: string;
  /** The user a fact is booked to (for a sale, its cashier). */
  user?: string;
  customer?: string;
  /** One or several financial accounts. */
  accounts?: string[];
}

/**
 * A metric's figures for one key, by proto field name, as JS numbers (whole rupiah and unit counts fit a double). A
 * field the answer did not carry is ABSENT, never 0, so the table shows "—" rather than a zero that never happened.
 */
export type MetricBody = Record<string, number>;

/** A row key: an entity's UUID (`""` = walk-in under the customer group) or a period's first day. */
export type ReportKey = string;

/** What every request shares: what the rows are, which metrics, under which filters. */
export interface ReportScope {
  groupBy: TableGroup;
  metricIds: string[];
  filters: ReportFilters;
}

export interface RowsRequest extends ReportScope {
  sort: ReportSort;
  /** 0-based, as <Pagination> counts. */
  page: number;
  /** 1..MAX_PAGE_SIZE. On a phone, Load more grows it. */
  pageSize: number;
}

export interface ReportHeadline {
  /** metricId → the headline body (group SUMMARY). */
  summary: Record<string, MetricBody>;
  /** See ReportResult.asOfUnix. */
  asOfUnix?: number;
}

export interface ReportRows {
  /**
   * The group these keys are rows of. A screen that keeps the last answer on screen while the next loads must name
   * and draw the keys by THIS group, never the one the page has just switched to (an id read as a day is not a date).
   */
  groupBy: TableGroup;
  /** The rows, in order. */
  keys: ReportKey[];
  /** Whether another page follows (the search reads limit + 1; there is no total). */
  hasNext: boolean;
  /** metricId → key → body. Every key of `keys` is present. */
  cells: Record<string, Record<ReportKey, MetricBody>>;
  /** See ReportResult.asOfUnix. */
  asOfUnix?: number;
}

export interface ReportResult extends ReportRows {
  summary: Record<string, MetricBody>;
  /**
   * AS OF WHEN, unix seconds: the OLDEST of the asked services' times. Each service's figures hold every change made
   * before its own time, so the report as a whole holds what was made before the oldest. Unset when nothing was asked.
   */
  asOfUnix?: number;
}

/** The server's ceiling on a search page and on a fill's keys (metric.MaxPage). */
export const MAX_PAGE_SIZE = 200;

// ── the wire ────────────────────────────────────────────────────────────────────────────────────

type Filter = MessageInitShape<typeof FilterItemSchema>;

/**
 * The shape every analytic service's client shares. Each service's own messages differ only in their type names, so
 * a generated client satisfies this as it is.
 */
export interface MetricClient {
  metricSearch(req: {
    groupBy: PbGroupType;
    filters: Filter[];
    sort: { metricId: string; field: string; sortType: SortType };
    page: { offset: number; limit: number };
  }): Promise<{ keys?: MetricKeys; hasNext: boolean }>;
  metricData(req: {
    groupBy: PbGroupType;
    filters: Filter[];
    keys?: MessageInitShape<typeof MetricKeysSchema>;
    metricIds: string[];
  }): Promise<{ metricDatas: AnyMetricData[]; asOfUnix: bigint }>;
}

/**
 * One answer of any service's MetricData: a oneof whose case is the metric's headline (a metric message) or a page
 * of keys (a message holding an `items` map of metric messages).
 */
export interface AnyMetricData {
  m: { case: string | undefined; value?: unknown };
}

/** Each service's client. A test hands in its own through `clients`. */
const SERVICE_CLIENTS: Record<AnalyticService, MetricClient> = {
  sale: saleAnalyticClient,
  stock: stockAnalyticClient,
  finance: financeAnalyticClient,
};

export type ServiceClients = Partial<Record<AnalyticService, MetricClient>>;

function clientOf(service: AnalyticService, clients: ServiceClients | undefined): MetricClient {
  return clients?.[service] ?? SERVICE_CLIENTS[service];
}

/** The filters as the contract carries them. The date range is always sent; an unset entity filter is not. */
export function wireFilters(filters: ReportFilters): Filter[] {
  const out: Filter[] = [{ f: { case: "dateRangeFilter", value: { dateMin: filters.from, dateMax: filters.to } } }];

  if (filters.product) out.push({ f: { case: "productFilter", value: { productId: filters.product } } });
  if (filters.user) out.push({ f: { case: "userFilter", value: { userId: filters.user } } });
  if (filters.customer) out.push({ f: { case: "customerFilter", value: { customerId: filters.customer } } });
  if (filters.accounts && filters.accounts.length > 0) {
    out.push({ f: { case: "accountFilter", value: { accountIds: filters.accounts } } });
  }

  return out;
}

function wireKeys(group: TableGroup, keys: ReportKey[]): MessageInitShape<typeof MetricKeysSchema> {
  return isTimeGroup(group) ? { k: { case: "days", value: { days: keys } } } : { k: { case: "ids", value: { ids: keys } } };
}

function keysOf(found: MetricKeys | undefined): ReportKey[] {
  const k = found?.k;
  if (k?.case === "days") return k.value.days;
  if (k?.case === "ids") return k.value.ids;

  return [];
}

/** A metric message as a body: each figure field by its proto name. A field the message does not carry is left out. */
function bodyOf(def: MetricDef, message: unknown): MetricBody {
  const values = (message ?? {}) as Record<string, unknown>;
  const out: MetricBody = {};

  for (const field of def.fields) {
    const value = values[field.localName];
    if (typeof value === "bigint" || typeof value === "number") out[field.name] = Number(value);
  }

  return out;
}

function typeNameOf(message: unknown): string | undefined {
  return (message as { $typeName?: string } | undefined)?.$typeName;
}

/**
 * The answer for `def`: its headline body, or a body per key. The contract answers in the asked order; a message of
 * another metric in this place is a broken contract, and it fails loudly rather than filing figures under the wrong
 * metric's columns.
 */
function answerOf(def: MetricDef, data: AnyMetricData | undefined): { summary?: MetricBody; items?: Record<ReportKey, MetricBody> } {
  const m = data?.m;
  if (!m || m.case === undefined) return {};

  const expected = def.schema.typeName;
  const value = m.value as { $typeName?: string; items?: Record<string, unknown> };

  if (value.items === undefined) {
    if (value.$typeName !== expected) throw new Error(`${def.metricId}: the headline answered ${value.$typeName}, not ${expected}`);

    return { summary: bodyOf(def, value) };
  }

  const items: Record<ReportKey, MetricBody> = {};
  for (const [key, message] of Object.entries(value.items)) {
    if (typeNameOf(message) !== expected) throw new Error(`${def.metricId}: a row answered ${typeNameOf(message)}, not ${expected}`);
    items[key] = bodyOf(def, message);
  }

  return { items };
}

/** The chosen metrics a request may ask, grouped by the service that serves them, in the order they were chosen. */
function byService(defs: MetricDef[]): MetricDef[][] {
  const out = new Map<AnalyticService, MetricDef[]>();
  for (const def of defs) out.set(def.service, [...(out.get(def.service) ?? []), def]);

  return [...out.values()];
}

/** The chosen metrics the group can read. The page never asks another; an old link might. */
function readableDefs(scope: ReportScope): MetricDef[] {
  return defsOf(scope.metricIds).filter((d) => d.supportedGroupBy.includes(scope.groupBy));
}

function oldest(times: bigint[]): number | undefined {
  const set = times.filter((t) => t > 0n);
  if (set.length === 0) return undefined;

  return Number(set.reduce((a, b) => (b < a ? b : a)));
}

// ── the steps ───────────────────────────────────────────────────────────────────────────────────

export const EMPTY_HEADLINE: ReportHeadline = { summary: {} };

/** THE HEADLINE — every chosen metric grouped by SUMMARY, one call per service, all at once. */
export async function loadHeadline(scope: ReportScope, clients?: ServiceClients): Promise<ReportHeadline> {
  const served = byService(readableDefs(scope));
  if (served.length === 0) return EMPTY_HEADLINE;

  const filters = wireFilters(scope.filters);
  const answers = await Promise.all(
    served.map((defs) =>
      clientOf(defs[0]!.service, clients).metricData({
        groupBy: PB_GROUP.summary,
        filters,
        metricIds: defs.map((d) => d.metricId),
      }),
    ),
  );

  const summary: ReportHeadline["summary"] = {};
  served.forEach((defs, s) => {
    defs.forEach((def, i) => {
      summary[def.metricId] = answerOf(def, answers[s]!.metricDatas[i]).summary ?? {};
    });
  });

  return { summary, asOfUnix: oldest(answers.map((a) => a.asOfUnix)) };
}

/** The keys of one page: searched on the ranking metric's service, or listed from the time spine. */
async function pageKeys(req: RowsRequest, clients?: ServiceClients): Promise<{ keys: ReportKey[]; hasNext: boolean }> {
  const offset = req.page * req.pageSize;

  if (req.sort.by === "field") {
    const ranker = metricById(req.sort.metricId);
    if (!ranker || !req.metricIds.includes(ranker.metricId) || !ranker.supportedGroupBy.includes(req.groupBy)) {
      return { keys: [], hasNext: false };
    }

    const res = await clientOf(ranker.service, clients).metricSearch({
      groupBy: PB_GROUP[req.groupBy],
      filters: wireFilters(req.filters),
      sort: {
        metricId: ranker.metricId,
        field: req.sort.field,
        sortType: req.sort.dir === "asc" ? SortType.ASC : SortType.DESC,
      },
      page: { offset, limit: req.pageSize },
    });

    return { keys: keysOf(res.keys), hasNext: res.hasNext };
  }

  // Sorted by the period: the browser lists every period in the range, newest first unless asked otherwise.
  if (!isTimeGroup(req.groupBy)) return { keys: [], hasNext: false };

  const spine = timeSpine(req.filters.from, req.filters.to, req.groupBy);
  if (req.sort.dir === "desc") spine.reverse();

  return { keys: spine.slice(offset, offset + req.pageSize), hasNext: spine.length > offset + req.pageSize };
}

export const EMPTY_ROWS: Omit<ReportRows, "groupBy"> = { keys: [], hasNext: false, cells: {} };

/**
 * THE ROWS — step 1 (search or spine), then step 2 (every service fills the same keys, in parallel). `onKeys` hears
 * the keys between the two, so the rows' names resolve while the figures load.
 */
export async function loadRows(
  req: RowsRequest,
  onKeys?: (group: TableGroup, keys: ReportKey[]) => void,
  clients?: ServiceClients,
): Promise<ReportRows> {
  const defs = readableDefs(req);
  if (defs.length === 0) return { groupBy: req.groupBy, ...EMPTY_ROWS };

  const { keys, hasNext } = await pageKeys(req, clients);
  onKeys?.(req.groupBy, keys);

  const served = byService(defs);
  const cells: ReportRows["cells"] = {};
  if (keys.length === 0) {
    for (const def of defs) cells[def.metricId] = {};

    return { groupBy: req.groupBy, keys, hasNext, cells };
  }

  const filters = wireFilters(req.filters);
  const answers = await Promise.all(
    served.map((defsOf) =>
      clientOf(defsOf[0]!.service, clients).metricData({
        groupBy: PB_GROUP[req.groupBy],
        filters,
        keys: wireKeys(req.groupBy, keys),
        metricIds: defsOf.map((d) => d.metricId),
      }),
    ),
  );

  served.forEach((defsOf, s) => {
    defsOf.forEach((def, i) => {
      const items = answerOf(def, answers[s]!.metricDatas[i]).items ?? {};
      // Every key the page shows has a body: one the answer left out has no figures (absent, "—"), never zeros.
      cells[def.metricId] = Object.fromEntries(keys.map((key) => [key, items[key] ?? {}]));
    });
  });

  return { groupBy: req.groupBy, keys, hasNext, cells, asOfUnix: oldest(answers.map((a) => a.asOfUnix)) };
}

/** The headline and the rows together. The headline is asked first and does not wait for the search. */
export async function loadReport(
  req: RowsRequest,
  onKeys?: (group: TableGroup, keys: ReportKey[]) => void,
  clients?: ServiceClients,
): Promise<ReportResult> {
  const headline = loadHeadline(req, clients);
  // Awaited below, so a failed headline still fails the report; caught here so it is never an unhandled rejection
  // while the rows are still loading.
  headline.catch(() => undefined);

  const rows = await loadRows(req, onKeys, clients);
  const head = await headline;

  return { ...rows, summary: head.summary, asOfUnix: oldestOf(rows.asOfUnix, head.asOfUnix) };
}

/** The older of two "as of" times, either possibly unset. */
export function oldestOf(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;

  return Math.min(a, b);
}
