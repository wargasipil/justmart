import { HStack, SimpleGrid, Stack, Text } from "@chakra-ui/react";
import { Clock, Info } from "lucide-react";
import { useTranslation } from "react-i18next";

import SummaryTile from "../../components/SummaryTile";
import { type MetricDef, type TableGroup, isTimeGroup, metricById } from "../../lib/analytics/catalogue";
import { formatFigure } from "../../lib/analytics/figures";
import type { MetricBody, ReportSort } from "../../lib/analytics/provider";
import { formatDay, headlineColumns, positionMoment } from "../../lib/analytics/view";
import { formatDateOnly } from "../../lib/dateRange";
import { formatUnix } from "../../lib/format";
import { fieldLabel, groupPlural, metricLabel } from "./labels";

// THE HEADLINE — one tile per figure on the table, each the same metric read with group SUMMARY over the same filters:
// everything the filters cover, never a sum of the page on screen (Summary HARD RULE), so it equals the sum of every
// row on every page. The sorted figure's tile leads. A position (stock on hand, a balance) is the figure at the end of
// the range, never later than today, and its tile says which day; an opening balance stands at the range's start, and
// its tile says so.
export function ReportHeadline({
  defs,
  summary,
  sort,
  from,
  to,
}: {
  defs: MetricDef[];
  summary: Record<string, MetricBody>;
  sort: ReportSort | null;
  /** The range's first day: the day an opening balance stands at the start of. */
  from: string;
  /** The range's last day: the day a position stands on. */
  to: string;
}) {
  const { t, i18n } = useTranslation();
  const today = formatDateOnly(new Date());

  return (
    // Two tiles a row on a phone too (the owner, 2026-12-11): Cash flow's 14
    // figures stacked one a row took 1.6 phone screens before the table.
    <SimpleGrid columns={{ base: 2, lg: 4 }} gap={3} data-testid="analytics-headline">
      {headlineColumns(defs, sort).map(({ def, field, id }) => {
        const position = field.kind === "position" || field.kind === "unitsPosition";
        const moment = positionMoment(field.name, from, to, today);
        const date = formatDay(moment.day, i18n.language);
        const caption = [
          defs.length > 1 ? metricLabel(t, def) : "",
          position ? t(moment.at === "start" ? "analytics.report.positionFrom" : "analytics.report.positionAt", { date }) : "",
        ]
          .filter(Boolean)
          .join(" · ");

        return (
          <SummaryTile
            key={id}
            label={fieldLabel(t, def, field.name)}
            value={formatFigure(field.kind, summary[def.metricId]?.[field.name], i18n.language)}
            caption={caption || undefined}
          />
        );
      })}
    </SimpleGrid>
  );
}

/**
 * WHAT THE ROWS ARE. Sorted by a figure, the metric owning it decides which rows exist (a product with no sale in the
 * range is not a row of Product sales), so the line names it; sorted by the period, every period in the range is a
 * row, quiet ones included.
 */
export function RowsLine({ groupBy, sort }: { groupBy: TableGroup; sort: ReportSort | null }) {
  const { t } = useTranslation();
  if (!sort) return null;

  const groups = groupPlural(t, groupBy);
  let text: string;
  if (sort.by === "key" && isTimeGroup(groupBy)) {
    text = t("analytics.report.rowsLine.period", { groups, order: t(`analytics.report.dateDir.${sort.dir}`) });
  } else if (sort.by === "field") {
    const def = metricById(sort.metricId);
    if (!def) return null;
    text = t("analytics.report.rowsLine.ranked", {
      groups,
      metric: metricLabel(t, def),
      field: fieldLabel(t, def, sort.field),
      order: t(`analytics.report.dir.${sort.dir}`),
    });
  } else {
    return null;
  }

  return (
    <HStack gap={2} color="fg.muted" fontSize="sm" data-testid="analytics-rows-line">
      <Info size={14} />
      <Text>{text}</Text>
    </HStack>
  );
}

/** AS OF WHEN the figures are: the oldest of the services read (each service's figures hold every change before it). */
export function AsOfLine({ asOfUnix }: { asOfUnix?: number }) {
  const { t } = useTranslation();
  if (!asOfUnix) return null;

  return (
    <Stack gap={0}>
      <HStack gap={1.5} color="fg.muted" fontSize="xs" data-testid="analytics-as-of">
        <Clock size={12} />
        <Text>{t("analytics.report.asOf", { time: formatUnix(asOfUnix) })}</Text>
      </HStack>
    </Stack>
  );
}
