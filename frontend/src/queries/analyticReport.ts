import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { isIdGroup } from "../lib/analytics/catalogue";
import { catchUpDelay } from "../lib/analytics/catchUp";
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

/** When a sale was last completed or refunded in this browser (unix ms); 0 until one is. */
let lastSaleChangeMs = 0;

/**
 * A sale was completed or refunded in this browser (queries/sales.ts). Every report read is stale from now: the
 * report's 30 s cache would otherwise serve it without the sale, and the sale queries' own invalidation does not reach
 * these keys. A Dashboard opened afterwards also reads its today figures until the fold has passed this moment.
 */
export function noteSaleChanged(qc: QueryClient): void {
  lastSaleChangeMs = Date.now();
  void qc.invalidateQueries({ queryKey: analyticReportKeys.all });
}

/** How a screen that shows the figures as they are now reads them (the Dashboard; the report page passes none). */
export interface LiveRead {
  /** "always": read again each time the screen opens, never from the 30 s cache. */
  refetchOnMount?: "always";
  /** How soon to read again, given the answer's as-of; false: not again. */
  readAgainIn?: (asOfUnix: number | undefined) => number | false;
}

export function useReportHeadlineQuery(scope: ReportScope | undefined, live: LiveRead = {}) {
  const { readAgainIn } = live;

  return useQuery({
    queryKey: scope ? analyticReportKeys.headline(scope) : [...analyticReportKeys.all, "headline", "none"],
    queryFn: () => loadHeadline(scope!),
    enabled: scope !== undefined,
    refetchOnMount: live.refetchOnMount ?? true,
    refetchInterval: readAgainIn ? (q) => readAgainIn(q.state.data?.asOfUnix) : undefined,
  });
}

export function useReportRowsQuery(req: RowsRequest | undefined, live: LiveRead = {}) {
  const qc = useQueryClient();
  const queryKey = req ? analyticReportKeys.rows(req) : [...analyticReportKeys.all, "rows", "none"];
  const { readAgainIn } = live;

  return useQuery({
    queryKey,
    placeholderData: keepPageData(queryKey),
    queryFn: () =>
      loadRows(req!, (group, keys) => {
        if (isIdGroup(group)) prefetchRefs(qc, group, keys);
      }),
    enabled: req !== undefined,
    refetchOnMount: live.refetchOnMount ?? true,
    refetchInterval: readAgainIn ? (q) => readAgainIn(q.state.data?.asOfUnix) : undefined,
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
 * The metrics the OWNER's Dashboard reads (CLAUDE.md "Analytics"): Sales (revenue fee-inclusive, profit, the number
 * of sales) and Product sales (units sold). A refund counts on its own day in both, so a refund today of an earlier
 * day's sale takes it back from today on every tile alike (the owner, 2026-12-11: all the sales tiles follow the
 * metric, as profit already did, rather than a live count of today's completed sales beside an event-fed profit).
 */
export const DASHBOARD_SALES_METRIC = "metrics/sales";
export const DASHBOARD_ITEMS_METRIC = "metrics/sales/items";

export interface DashboardToday {
  /** Revenue, fee-inclusive, net of today's refunds. */
  revenue: number;
  profit: number;
  /** Sales completed today less sales refunded today. */
  sales: number;
  /** Units (base units) sold today less units refunded today. */
  items: number;
}

export interface DashboardSales {
  /** Today's figures from the Sales and Product sales headlines (0 until they load). */
  today: DashboardToday;
  /** Revenue per day for the last 7 days, today included, oldest first; a day with no sale is 0. */
  trend: Array<{ day: string; revenue: number }>;
  trendLoading: boolean;
}

/**
 * Today's figures and the 7-day revenue trend, through the report's own two queries: a Dashboard figure and the
 * report's figure for the same days are then one cache entry and cannot disagree.
 */
export function useDashboardSalesQuery(): DashboardSales {
  const SALES = DASHBOARD_SALES_METRIC;
  const today = formatDateOnly(new Date());

  // Both are read again each time the Dashboard opens: the report's 30 s cache would otherwise show a sale just made
  // at the till only half a minute later (the live snapshot these tiles replace was reloaded by every sale). And an
  // answer the fold has not caught up with yet (its as-of short of the opening, or of the last sale made in this
  // browser: a busy Postgres folds a sale up to about a second after it answered) is read again a second later, for
  // at most 15 s (lib/analytics/catchUp.ts). Once the as-of is current, nothing is read again.
  const [openedMs] = useState(() => Date.now());
  const live: LiveRead = {
    refetchOnMount: "always",
    readAgainIn: (asOfUnix) => catchUpDelay(asOfUnix, { openedMs, saleMs: lastSaleChangeMs }, Date.now()),
  };

  const headline = useReportHeadlineQuery(
    { groupBy: "daily", metricIds: [SALES, DASHBOARD_ITEMS_METRIC], filters: { from: today, to: today } },
    live,
  );
  // A time group sorted by its period asks no search: the browser lists the 7 days, quiet ones included, so a day with
  // no sale is a 0 on the chart rather than a gap. Today's point is the revenue tile's figure, so it catches up alike.
  const rows = useReportRowsQuery(
    {
      groupBy: "daily",
      metricIds: [SALES],
      filters: { from: addDays(today, -6), to: today },
      sort: { by: "key", dir: "asc" },
      page: 0,
      pageSize: 7,
    },
    live,
  );

  return {
    today: {
      revenue: headline.data?.summary[SALES]?.revenue ?? 0,
      profit: headline.data?.summary[SALES]?.profit ?? 0,
      sales: headline.data?.summary[SALES]?.sales_count ?? 0,
      items: headline.data?.summary[DASHBOARD_ITEMS_METRIC]?.qty_sold ?? 0,
    },
    trend: (rows.data?.keys ?? []).map((day) => ({ day, revenue: rows.data?.cells[SALES]?.[day]?.revenue ?? 0 })),
    trendLoading: rows.isLoading,
  };
}
