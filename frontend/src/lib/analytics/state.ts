// THE REPORT'S RULES — what a change to the report does to the rest of it, as pure functions over ReportState, so the
// page only calls them and announces what they dropped (CLAUDE.md "Analytics revamp", ported from warehouse_revamp's
// analytic page):
//
//   a new GROUP drops the metrics it cannot read      the rows ARE the group, so the metrics give way, never the group
//   a new METRIC drops the filters it cannot use      every number on screen keeps answering the same question
//   every change but a page turn goes back to page 0
//
// And what the report asks the server: only the filters every chosen metric shares, over local days, never a range the
// server refuses for its length.

import {
  type FilterType,
  type MetricDef,
  type TableGroup,
  defsOf,
  fieldByName,
  isTimeGroup,
  metricById,
  sharedFilters,
} from "./catalogue";
import { rangeTooLong, reportDays } from "./period";
import type { ReportFilters, ReportScope, ReportSort, RowsRequest } from "./provider";
import type { ReportState } from "./url";

/** Every filter naming entities — what a new metric that cannot use one clears. */
const ENTITY_FILTERS: readonly Exclude<FilterType, "dateRange">[] = ["product", "user", "customer", "account"];

/** Whether the report has an entity filter of this type set. */
export function filterIsSet(state: ReportState, type: Exclude<FilterType, "dateRange">): boolean {
  return type === "account" ? state.accounts.length > 0 : state[type] !== "";
}

function cleared(type: Exclude<FilterType, "dateRange">): Partial<ReportState> {
  return type === "account" ? { accounts: [] } : { [type]: "" };
}

/**
 * The sort a table falls back to: a time group reads newest first; an id group ranks by the first chosen metric's
 * first sortable field, largest first. null when an id group has no metric to rank by (the empty report).
 */
export function defaultSort(groupBy: TableGroup, metricIds: readonly string[]): ReportSort | null {
  if (isTimeGroup(groupBy)) return { by: "key", dir: "desc" };

  for (const def of defsOf(metricIds)) {
    const field = def.fields.find((f) => f.canSort);
    if (field) return { by: "field", metricId: def.metricId, field: field.name, dir: "desc" };
  }

  return null;
}

/** The sort the table is read by: the chosen one, else the default. */
export function effectiveSort(state: ReportState): ReportSort | null {
  return state.sort ?? defaultSort(state.groupBy, state.metricIds);
}

/** The metric whose figure decides which rows exist and their order — the "rows are…" line names it. */
export function rankingMetric(state: ReportState): MetricDef | undefined {
  const sort = effectiveSort(state);

  return sort?.by === "field" ? metricById(sort.metricId) : undefined;
}

/** Any change but a page turn: merged, and back to page 0. */
export function withChange(state: ReportState, next: Partial<ReportState>): ReportState {
  return { ...state, ...next, page: 0 };
}

/**
 * A NEW GROUP removes the metrics that cannot be read by it, and the sort that went with them (or a period sort, for an
 * id group). Returns what it removed so the page can say so.
 */
export function withGroup(state: ReportState, groupBy: TableGroup): { state: ReportState; dropped: MetricDef[] } {
  const defs = defsOf(state.metricIds);
  const kept = defs.filter((d) => d.supportedGroupBy.includes(groupBy));
  const dropped = defs.filter((d) => !d.supportedGroupBy.includes(groupBy));

  const sort = state.sort;
  const sortKept =
    sort?.by === "field" ? kept.some((d) => d.metricId === sort.metricId) : sort?.by === "key" && isTimeGroup(groupBy);

  return {
    state: withChange(state, { groupBy, metricIds: kept.map((d) => d.metricId), sort: sortKept ? sort : null }),
    dropped,
  };
}

/**
 * A NEW METRIC removes the entity filters it cannot use (it would otherwise read a different question than the metrics
 * beside it). A metric the group cannot read, or one already chosen, changes nothing: the picker greys out the first.
 * Returns the filters it cleared so the page can say so.
 */
export function withMetricAdded(state: ReportState, metricId: string): { state: ReportState; droppedFilters: FilterType[] } {
  const def = metricById(metricId);
  if (!def || state.metricIds.includes(metricId) || !def.supportedGroupBy.includes(state.groupBy)) {
    return { state, droppedFilters: [] };
  }

  const next = sharedFilters([...defsOf(state.metricIds), def]);
  const lost = ENTITY_FILTERS.filter((f) => filterIsSet(state, f) && !next.includes(f));

  return {
    state: withChange(state, {
      metricIds: [...state.metricIds, metricId],
      ...Object.assign({}, ...lost.map(cleared)),
    }),
    droppedFilters: lost,
  };
}

/** A metric taken off: its sort goes with it. Filters stay — fewer metrics can only share more of them. */
export function withMetricRemoved(state: ReportState, metricId: string): ReportState {
  const sortGone = state.sort?.by === "field" && state.sort.metricId === metricId;

  return withChange(state, {
    metricIds: state.metricIds.filter((id) => id !== metricId),
    sort: sortGone ? null : state.sort,
  });
}

/** A header click: the field's sort, flipped when it already sorts the table (descending first). */
export function withSortBy(state: ReportState, metricId: string, field: string): ReportState {
  const def = metricById(metricId);
  if (!def || !state.metricIds.includes(metricId) || !fieldByName(def, field)?.canSort) return state;

  const current = effectiveSort(state);
  const same = current?.by === "field" && current.metricId === metricId && current.field === field;
  const dir = same && current.dir === "desc" ? "asc" : "desc";

  return withChange(state, { sort: { by: "field", metricId, field, dir } });
}

/** The filters the report sends: the range as local days, and each entity filter every chosen metric supports. */
export function reportFilters(state: ReportState): ReportFilters {
  const shared = sharedFilters(defsOf(state.metricIds));
  const { from, to } = reportDays(state.range);
  const on = (f: FilterType) => shared.includes(f);

  return {
    from,
    to,
    ...(on("product") && state.product ? { product: state.product } : {}),
    ...(on("user") && state.user ? { user: state.user } : {}),
    ...(on("customer") && state.customer ? { customer: state.customer } : {}),
    ...(on("account") && state.accounts.length > 0 ? { accounts: state.accounts } : {}),
  };
}

/** Why a report is not asked: nothing chosen, or a range the server refuses (the page says which). */
export type NotAsked = "noMetric" | "rangeTooLong";

/**
 * What the report asks the server, or why it asks nothing. The headline's scope carries no sort and no page (paging
 * must not refetch it); the rows' request carries both.
 */
export function reportRequest(
  state: ReportState,
): { scope: ReportScope; rows: RowsRequest; notAsked?: undefined } | { notAsked: NotAsked } {
  const filters = reportFilters(state);
  if (rangeTooLong(filters.from, filters.to)) return { notAsked: "rangeTooLong" };

  const sort = effectiveSort(state);
  if (state.metricIds.length === 0 || !sort) return { notAsked: "noMetric" };

  const scope: ReportScope = { groupBy: state.groupBy, metricIds: state.metricIds, filters };

  return { scope, rows: { ...scope, sort, page: state.page, pageSize: state.pageSize } };
}
