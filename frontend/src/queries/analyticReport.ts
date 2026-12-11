import { useQuery, useQueryClient } from "@tanstack/react-query";

import { isIdGroup } from "../lib/analytics/catalogue";
import { addDays } from "../lib/analytics/period";
import {
  EMPTY_HEADLINE,
  type ReportHeadline,
  type ReportRows,
  type ReportScope,
  type RowsRequest,
  loadHeadline,
  loadRows,
  oldestOf,
} from "../lib/analytics/provider";
import { type NotAsked, reportRequest } from "../lib/analytics/state";
import type { ReportState } from "../lib/analytics/url";
import { formatDateOnly } from "../lib/dateRange";
import { keepPageData } from "../lib/pagination";
import { prefetchRefs } from "./refs";

// THE ANALYTICS REPORT's queries (CLAUDE.md "Analytics revamp"). Two queries fired together, so the headline is asked
// in parallel with the search, as loadReport does:
//
//   headline   keyed by the metrics and the filters only: paging, sorting and switching between groups that keep the
//              same metrics never refetch it (Summary HARD RULE: the summary hook drops paging from its key).
//   rows       keyed by the whole request, with keepPageData: a page turn or a Load-more keeps the rows on screen
//              while the next page loads; a new filter, group, sort or metric starts empty (Pagination HARD RULE).
//
// The moment the search answers, the rows' names start resolving (prefetchRefs), beside the figures.

export const analyticReportKeys = {
  all: ["analyticReport"] as const,
  headline: (scope: ReportScope) =>
    ["analyticReport", "headline", { metricIds: scope.metricIds, filters: scope.filters }] as const,
  rows: (req: RowsRequest) => ["analyticReport", "rows", req] as const,
};

export function useReportHeadlineQuery(scope: ReportScope | undefined) {
  return useQuery({
    queryKey: scope ? analyticReportKeys.headline(scope) : [...analyticReportKeys.all, "headline", "none"],
    queryFn: () => loadHeadline(scope!),
    enabled: scope !== undefined,
  });
}

export function useReportRowsQuery(req: RowsRequest | undefined) {
  const qc = useQueryClient();
  const queryKey = req ? analyticReportKeys.rows(req) : [...analyticReportKeys.all, "rows", "none"];

  return useQuery({
    queryKey,
    placeholderData: keepPageData(queryKey),
    queryFn: () =>
      loadRows(req!, (group, keys) => {
        if (isIdGroup(group)) prefetchRefs(qc, group, keys);
      }),
    enabled: req !== undefined,
  });
}

export interface AnalyticReport {
  /** Why nothing was asked (no metric chosen, a range too long); undefined when the report was asked. */
  notAsked?: NotAsked;
  headline: ReportHeadline;
  /** undefined until the first page arrives. While the next page loads, the previous page (`isPlaceholderData`). */
  rows?: ReportRows;
  /** The oldest of every answer's "as of" time. */
  asOfUnix?: number;
  headlineLoading: boolean;
  rowsLoading: boolean;
  /** A page turn or Load more in flight, with the previous rows still shown. */
  isPlaceholderData: boolean;
  isFetching: boolean;
  error: unknown;
}

/** The report the state describes: its headline and its page of rows. */
export function useAnalyticReport(state: ReportState): AnalyticReport {
  const request = reportRequest(state);
  const scope = request.notAsked ? undefined : request.scope;
  const rowsReq = request.notAsked ? undefined : request.rows;

  const headline = useReportHeadlineQuery(scope);
  const rows = useReportRowsQuery(rowsReq);

  return {
    notAsked: request.notAsked,
    headline: headline.data ?? EMPTY_HEADLINE,
    rows: rows.data,
    asOfUnix: oldestOf(headline.data?.asOfUnix, rows.data?.asOfUnix),
    headlineLoading: headline.isLoading,
    rowsLoading: rows.isLoading,
    isPlaceholderData: rows.isPlaceholderData,
    isFetching: headline.isFetching || rows.isFetching,
    error: headline.error ?? rows.error,
  };
}

// ── the Dashboard ───────────────────────────────────────────────────────────────────────────────

/**
 * The metric the OWNER's Dashboard reads (CLAUDE.md "Analytics"): Sales, whose revenue INCLUDES the service fee, so
 * its profit and trend answer the same question as the live revenue tile beside them.
 */
export const DASHBOARD_SALES_METRIC = "metrics/sales";

export interface DashboardSales {
  /** The Sales headline's profit over today (0 until it loads). */
  profitToday: number;
  /** Revenue per day for the last 7 days, today included, oldest first; a day with no sale is 0. */
  trend: Array<{ day: string; revenue: number }>;
  trendLoading: boolean;
}

/**
 * Today's profit and the 7-day revenue trend, through the report's own two queries: a Dashboard figure and the
 * report's figure for the same days are then one cache entry and cannot disagree.
 */
export function useDashboardSalesQuery(): DashboardSales {
  const SALES = DASHBOARD_SALES_METRIC;
  const today = formatDateOnly(new Date());

  const headline = useReportHeadlineQuery({ groupBy: "daily", metricIds: [SALES], filters: { from: today, to: today } });
  // A time group sorted by its period asks no search: the browser lists the 7 days, quiet ones included, so a day with
  // no sale is a 0 on the chart rather than a gap.
  const rows = useReportRowsQuery({
    groupBy: "daily",
    metricIds: [SALES],
    filters: { from: addDays(today, -6), to: today },
    sort: { by: "key", dir: "asc" },
    page: 0,
    pageSize: 7,
  });

  return {
    profitToday: headline.data?.summary[SALES]?.profit ?? 0,
    trend: (rows.data?.keys ?? []).map((day) => ({ day, revenue: rows.data?.cells[SALES]?.[day]?.revenue ?? 0 })),
    trendLoading: rows.isLoading,
  };
}
