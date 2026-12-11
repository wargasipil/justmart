import { Box, Stack, Tabs, Text } from "@chakra-ui/react";
import { ChartLine, Table2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import PageHeader from "../../components/PageHeader";
import Pagination from "../../components/Pagination";
import { type TableGroup, defsOf, metricById, sharedFilters } from "../../lib/analytics/catalogue";
import { MAX_RANGE_DAYS, reportDays, spanDays } from "../../lib/analytics/period";
import { MAX_PAGE_SIZE } from "../../lib/analytics/provider";
import {
  effectiveSort,
  withChange,
  withGroup,
  withMetricAdded,
  withMetricRemoved,
} from "../../lib/analytics/state";
import type { ReportView } from "../../lib/analytics/url";
import { toast } from "../../lib/toaster";
import { useAnalyticReport } from "../../queries/analyticReport";
import { filterLabel, groupPlural, metricLabel } from "./labels";
import { AsOfLine, ReportHeadline, RowsLine } from "./ReportHeadline";
import ReportFilters from "./ReportFilters";
import ReportGraphs from "./ReportGraphs";
import ReportShape from "./ReportShape";
import ReportTable from "./ReportTable";
import { useReportState } from "./useReportState";
import { useRowLabels } from "./useRowLabels";

// /analytics — ONE COMPOSED REPORT (CLAUDE.md "Analytics revamp"): the owner picks what a row is (the group), which
// metrics are its columns (from any service), the filters every chosen metric shares, and one column to sort by. One
// service ranks the rows; every service fills them. The headline is the same metrics grouped by SUMMARY.
//
// The whole report lives in the URL (useReportState), and the last one is remembered per user on this device. Every
// rule about what a change does to the rest lives in lib/analytics/state.ts; this page calls it and says what dropped.
//
// Every change is built on `current()` (the last report written, even before it renders), never on the rendered
// `state`: two quick changes would otherwise each start from the screen, and the second would undo the first.
export default function AnalyticsReport() {
  const { t } = useTranslation();
  const { state, current, commit, reset, isDefault } = useReportState();
  const report = useAnalyticReport(state);

  const defs = defsOf(state.metricIds);
  const shared = sharedFilters(defs);
  const sort = effectiveSort(state);
  const { from, to } = reportDays(state.range);
  const rows = report.rows;
  const rowsGroup = rows?.groupBy ?? state.groupBy;
  const labelOf = useRowLabels(rowsGroup, rows?.keys ?? []);

  // A NEW GROUP drops the metrics it cannot read, and says so: the rows ARE the group, so the metrics give way.
  const setGroup = (groupBy: TableGroup) => {
    const { state: next, dropped } = withGroup(current(), groupBy);
    commit(next);
    if (dropped.length > 0) {
      toast.info(
        t("analytics.report.toast.metricRemoved", {
          count: dropped.length,
          metrics: dropped.map((d) => metricLabel(t, d)).join(", "),
        }),
        t("analytics.report.toast.metricRemovedReason", { count: dropped.length, groups: groupPlural(t, groupBy) }),
      );
    }
  };

  // A NEW METRIC clears the filters it cannot use, and says so: every number on screen keeps answering one question.
  const toggleMetric = (metricId: string, on: boolean) => {
    if (!on) {
      commit(withMetricRemoved(current(), metricId));
      return;
    }
    const { state: next, droppedFilters } = withMetricAdded(current(), metricId);
    commit(next);
    const def = metricById(metricId);
    if (droppedFilters.length > 0 && def) {
      const names = droppedFilters.map((f) => filterLabel(t, f)).join(", ");
      toast.info(
        t("analytics.report.toast.filterRemoved", { count: droppedFilters.length, filters: names }),
        t("analytics.report.toast.filterRemovedReason", { metric: metricLabel(t, def) }),
      );
    }
  };

  const tooLong = report.notAsked === "rangeTooLong";
  const failed = report.error != null && !rows;

  return (
    <Box>
      <PageHeader title={t("analytics.title")} description={t("analytics.description")} />
      <Stack gap={4}>
        <ReportShape
          groupBy={state.groupBy}
          defs={defs}
          onGroupChange={setGroup}
          onToggleMetric={toggleMetric}
          onReset={reset}
          canReset={!isDefault}
        />

        <ReportFilters
          shared={shared}
          range={state.range}
          values={state}
          onRangeChange={(range) => commit(withChange(current(), { range }))}
          onFilterChange={(next) => commit(withChange(current(), next))}
          groupBy={state.groupBy}
          defs={defs}
          sort={sort}
          onSortChange={(next) => commit(withChange(current(), { sort: next }))}
        />

        {tooLong && (
          <Text fontSize="sm" color="fg.error" data-testid="analytics-range-too-long">
            {t("analytics.report.rangeTooLong", { days: spanDays(from, to), max: MAX_RANGE_DAYS })}
          </Text>
        )}

        {report.notAsked === "noMetric" ? (
          <Text fontSize="sm" color="fg.muted" data-testid="analytics-no-metric">
            {t("analytics.report.empty.noMetric", { groups: groupPlural(t, state.groupBy) })}
          </Text>
        ) : (
          !tooLong && (
            <>
              <ReportHeadline defs={defs} summary={report.headline.summary} sort={sort} from={from} to={to} />

              {/* ONE VIEW AT A TIME — the same page of rows as a table or as charts. Switching keeps the page, the sort
                  and the filters. The graph mounts only on its tab (lazyMount), so Recharts measures a box that is on
                  screen; the rows line, the as-of line and the pager belong to both. */}
              <Tabs.Root
                value={state.view}
                onValueChange={(e) => commit({ ...current(), view: e.value as ReportView })}
                variant="line"
                lazyMount
                unmountOnExit
              >
                <Tabs.List>
                  <Tabs.Trigger value="table">
                    <Table2 size={16} />
                    {t("analytics.tab.table")}
                  </Tabs.Trigger>
                  <Tabs.Trigger value="graph">
                    <ChartLine size={16} />
                    {t("analytics.tab.graph")}
                  </Tabs.Trigger>
                </Tabs.List>

                <Stack gap={3} pt={3}>
                  <RowsLine groupBy={state.groupBy} sort={sort} />
                  {failed ? (
                    <Text fontSize="sm" color="fg.error" data-testid="analytics-load-failed">
                      {t("analytics.report.loadFailed")}
                    </Text>
                  ) : (
                    <>
                      <Tabs.Content value="table" p={0}>
                        <ReportTable
                          groupBy={rowsGroup}
                          keys={rows?.keys ?? []}
                          defs={defs}
                          cells={rows?.cells ?? {}}
                          labelOf={labelOf}
                          sort={sort}
                          onSortChange={(next) => commit(withChange(current(), { sort: next }))}
                          isLoading={report.rowsLoading}
                        />
                      </Tabs.Content>
                      <Tabs.Content value="graph" p={0}>
                        <ReportGraphs
                          groupBy={rowsGroup}
                          keys={rows?.keys ?? []}
                          defs={defs}
                          cells={rows?.cells ?? {}}
                          labelOf={labelOf}
                          isLoading={report.rowsLoading}
                        />
                      </Tabs.Content>
                    </>
                  )}
                  <AsOfLine asOfUnix={report.asOfUnix} />
                  {rows && (rows.keys.length > 0 || state.page > 0) && (
                    // No total: the search reads limit + 1 and says only whether another page follows.
                    <Pagination
                      page={state.page}
                      pageSize={state.pageSize}
                      hasNext={rows.hasNext}
                      rowCount={rows.keys.length}
                      maxPageSize={MAX_PAGE_SIZE}
                      loading={report.isPlaceholderData}
                      onPageChange={(page) => commit({ ...current(), page }, { remember: false })}
                      onPageSizeChange={(pageSize) => commit(withChange(current(), { pageSize }))}
                    />
                  )}
                </Stack>
              </Tabs.Root>
            </>
          )
        )}
      </Stack>
    </Box>
  );
}
