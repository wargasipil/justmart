// A REPORT'S STATE IS ITS URL (CLAUDE.md "Analytics revamp": "the whole report lives in the URL"): the group, the
// metrics, the range, the filters, the sort, the page and the view. A refresh keeps it, a new tab opens the same
// report and a link can be sent. A link carries the REPORT, never access: whoever opens it sees what their role allows.
//
//   ?g=product&m=metrics/sales/items,metrics/stock/ready&r=30d&s=metrics/sales/items:item_revenue:desc&n=50&v=graph
//   ?g=daily&m=metrics/sales&r=2026-11-01..2026-11-30&user=<uuid>
//
// READ FORGIVINGLY: a malformed value is ignored and the report opens without it, never an error page. A metric the
// link names that no longer exists, or that the link's group cannot read, is dropped; so is a sort on a field that
// cannot be sorted by or that belongs to no chosen metric.

import { DEFAULT_PAGE_SIZE } from "../pagination";
import { type DateRange, QUICK_RANGES, type RangePreset, absoluteRange, parseAbsolute, resolveRange } from "../dateRange";
import { type TableGroup, fieldByName, isTimeGroup, metricById, tableGroups } from "./catalogue";
import { isDay, reportDays } from "./period";
import { MAX_PAGE_SIZE, type ReportSort } from "./provider";

/** How the rows are drawn: the table by default, or the graph. */
export type ReportView = "table" | "graph";

export interface ReportState {
  groupBy: TableGroup;
  metricIds: string[];
  range: DateRange;
  /** "" = every. Each is shown, and sent, only while every chosen metric supports it. */
  product: string;
  user: string;
  customer: string;
  /** [] = every. */
  accounts: string[];
  /** null → the default sort for the group and the metrics (state.ts defaultSort). */
  sort: ReportSort | null;
  /** 0-based, as <Pagination> counts. */
  page: number;
  pageSize: number;
  view: ReportView;
}

export const DEFAULT_GROUP: TableGroup = "daily";
export const DEFAULT_RANGE_PRESET: RangePreset = "30d";

/** Every key a report is written with. A link with none of them is BARE: the menu's entry (remembered.ts). */
export const REPORT_PARAMS = ["g", "m", "r", "product", "user", "customer", "acc", "s", "p", "n", "v"] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

// ── the range ───────────────────────────────────────────────────────────────────────────────────

/**
 * A quick range by its name (re-resolved against now, so `30d` is always the last 30 days), or two local days
 * `from..to`, both inclusive. Anything else opens on the default range.
 */
export function parseRange(raw: string | null): DateRange {
  if (raw && (QUICK_RANGES as readonly string[]).includes(raw)) return resolveRange(raw as RangePreset);

  const [a, b, extra] = (raw ?? "").split("..");
  if (a && b && extra === undefined && isDay(a) && isDay(b) && a <= b) {
    const from = parseAbsolute(a)!;
    const last = parseAbsolute(b)!;
    const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);

    return absoluteRange(from, end);
  }

  return resolveRange(DEFAULT_RANGE_PRESET);
}

/** A quick range keeps its name; an absolute one is written as the days it covers (a metric reads whole days). */
export function formatRange(range: DateRange): string {
  if (range.preset !== "custom") return range.preset;
  const { from, to } = reportDays(range);

  return `${from}..${to}`;
}

// ── the sort ────────────────────────────────────────────────────────────────────────────────────

function parseSort(raw: string | null, groupBy: TableGroup, metricIds: string[]): ReportSort | null {
  if (!raw) return null;

  const [a, b, c, extra] = raw.split(":");
  if (extra !== undefined) return null;
  if (a === "key" && (b === "asc" || b === "desc") && c === undefined) {
    return isTimeGroup(groupBy) ? { by: "key", dir: b } : null;
  }
  if (!a || !b || (c !== "asc" && c !== "desc") || !metricIds.includes(a)) return null;

  const def = metricById(a);
  const field = def ? fieldByName(def, b) : undefined;

  return field?.canSort ? { by: "field", metricId: a, field: field.name, dir: c } : null;
}

export function formatSort(sort: ReportSort): string {
  return sort.by === "key" ? `key:${sort.dir}` : `${sort.metricId}:${sort.field}:${sort.dir}`;
}

// ── the whole report ────────────────────────────────────────────────────────────────────────────

function intIn(raw: string | null, min: number, max: number): number | undefined {
  if (raw === null || !/^\d+$/.test(raw)) return undefined;
  const n = Number(raw);

  return n >= min && n <= max ? n : undefined;
}

export function parseReportState(params: URLSearchParams): ReportState {
  const g = params.get("g");
  const groupBy = tableGroups().includes(g as TableGroup) ? (g as TableGroup) : DEFAULT_GROUP;

  // Unknown, repeated, or not readable by this group → dropped.
  const metricIds = [...new Set((params.get("m") ?? "").split(",").filter(Boolean))].filter((id) =>
    metricById(id)?.supportedGroupBy.includes(groupBy),
  );

  const idOf = (name: string) => {
    const raw = params.get(name);
    return raw && isUuid(raw) ? raw.toLowerCase() : "";
  };

  return {
    groupBy,
    metricIds,
    range: parseRange(params.get("r")),
    product: idOf("product"),
    user: idOf("user"),
    customer: idOf("customer"),
    accounts: [
      ...new Set(
        (params.get("acc") ?? "")
          .split(",")
          .filter(isUuid)
          .map((id) => id.toLowerCase()),
      ),
    ],
    sort: parseSort(params.get("s"), groupBy, metricIds),
    page: intIn(params.get("p"), 0, Number.MAX_SAFE_INTEGER) ?? 0,
    pageSize: intIn(params.get("n"), 1, MAX_PAGE_SIZE) ?? DEFAULT_PAGE_SIZE,
    view: params.get("v") === "graph" ? "graph" : "table",
  };
}

/** The report as a link. Defaults are left out (page 0, the default page size, the table), so links stay short. */
export function formatReportState(state: ReportState): URLSearchParams {
  const params = new URLSearchParams();
  params.set("g", state.groupBy);
  if (state.metricIds.length > 0) params.set("m", state.metricIds.join(","));
  params.set("r", formatRange(state.range));
  if (state.product) params.set("product", state.product);
  if (state.user) params.set("user", state.user);
  if (state.customer) params.set("customer", state.customer);
  if (state.accounts.length > 0) params.set("acc", state.accounts.join(","));
  if (state.sort) params.set("s", formatSort(state.sort));
  if (state.page > 0) params.set("p", String(state.page));
  if (state.pageSize !== DEFAULT_PAGE_SIZE) params.set("n", String(state.pageSize));
  if (state.view !== "table") params.set("v", state.view);

  return params;
}
