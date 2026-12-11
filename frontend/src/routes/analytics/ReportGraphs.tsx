import { SimpleGrid, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import BarChart, { barChartHeight } from "../../components/BarChart";
import ChartCard from "../../components/ChartCard";
import TrendChart from "../../components/TrendChart";
import { type FieldKind, type MetricDef, type TableGroup, isMoneyKind, isTimeGroup } from "../../lib/analytics/catalogue";
import { formatFigure, formatFigureTick, isWholeKind } from "../../lib/analytics/figures";
import type { MetricBody, ReportKey } from "../../lib/analytics/provider";
import { chartPlan, graphKeys } from "../../lib/analytics/view";
import { fieldLabel, kindLabel, metricLabel } from "./labels";

const LABEL = "__label";

// THE GRAPH — the table's page drawn as charts (it reads the same cells, so it can never disagree with the table): ONE
// CHART PER STAT TYPE among the columns, at most four series each, split beyond (lib/analytics/view.ts chartPlan).
//   periods     line charts (TrendChart), oldest first, whatever order the table lists them in
//   entities    bar charts (BarChart), in the table's order: its ranking
// A figure the answer did not carry is drawn at 0 (a line cannot skip a point); the table says "—" for it.
export default function ReportGraphs({
  groupBy,
  keys,
  defs,
  cells,
  labelOf,
  isLoading,
}: {
  groupBy: TableGroup;
  keys: ReportKey[];
  defs: MetricDef[];
  cells: Record<string, Record<ReportKey, MetricBody>>;
  labelOf: (key: ReportKey) => string;
  isLoading: boolean;
}) {
  const { t, i18n } = useTranslation();
  const plan = chartPlan(defs);
  if (plan.length === 0) return null;

  if (!isLoading && keys.length === 0) {
    return (
      <Text fontSize="sm" color="fg.muted" data-testid="analytics-graph-empty">
        {t("analytics.report.empty.noRows")}
      </Text>
    );
  }

  const time = isTimeGroup(groupBy);
  const points = graphKeys(groupBy, keys);
  const format = (kind: FieldKind) => ({
    money: isMoneyKind(kind),
    formatValue: (v: number) => formatFigure(kind, v, i18n.language),
    formatTick: (v: number) => formatFigureTick(kind, v, i18n.language),
    allowDecimals: !isWholeKind(kind),
  });

  return (
    <SimpleGrid columns={{ base: 1, lg: plan.length > 1 ? 2 : 1 }} gap={4} data-testid="analytics-graphs">
      {plan.map((chart) => {
        const series = chart.series.map((s, i) => ({
          dataKey: `s${i}`,
          label:
            defs.length > 1
              ? `${metricLabel(t, s.column.def)} · ${fieldLabel(t, s.column.def, s.column.field.name)}`
              : fieldLabel(t, s.column.def, s.column.field.name),
          colorIndex: s.colorIndex,
        }));
        const data = points.map((key) => {
          const row: Record<string, string | number> = { [LABEL]: labelOf(key) };
          chart.series.forEach((s, i) => {
            row[`s${i}`] = cells[s.column.def.metricId]?.[key]?.[s.column.field.name] ?? 0;
          });
          return row;
        });
        // A lone series names the chart itself (there is no legend to say what the line is); several share the stat
        // type's title, and the legend names each.
        const title =
          series.length === 1
            ? series[0]!.label
            : chart.parts > 1
              ? t("analytics.report.graphPart", { title: kindLabel(t, chart.kind), part: chart.part, parts: chart.parts })
              : kindLabel(t, chart.kind);

        return (
          <ChartCard
            key={chart.id}
            title={title}
            isLoading={isLoading}
            height={time ? "260px" : barChartHeight(points.length, series.length)}
          >
            {time ? (
              <TrendChart data={data} xKey={LABEL} series={series} {...format(chart.kind)} />
            ) : (
              <BarChart data={data} labelKey={LABEL} series={series} {...format(chart.kind)} />
            )}
          </ChartCard>
        );
      })}
    </SimpleGrid>
  );
}
