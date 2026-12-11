import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import MetricTable, {
  type MetricTableGroup,
  type MetricTableSort,
  ROW_HEADER_SORT,
  metricColumnKey,
} from "../../components/MetricTable";
import { type MetricDef, type TableGroup, isTimeGroup } from "../../lib/analytics/catalogue";
import type { MetricBody, ReportKey, ReportSort } from "../../lib/analytics/provider";
import { fieldLabel, groupLabel, metricLabel } from "./labels";

/** The report's sort as the table's, and back. */
function tableSort(sort: ReportSort | null): MetricTableSort | null {
  if (!sort) return null;

  return { column: sort.by === "key" ? ROW_HEADER_SORT : metricColumnKey(sort.metricId, sort.field), dir: sort.dir };
}

function reportSort(next: MetricTableSort): ReportSort {
  if (next.column === ROW_HEADER_SORT) return { by: "key", dir: next.dir };
  const at = next.column.lastIndexOf("|");

  return { by: "field", metricId: next.column.slice(0, at), field: next.column.slice(at + 1), dir: next.dir };
}

/** The chosen metrics as the table's column groups: one group per metric, a column per field. */
export function metricGroups(t: TFunction, defs: MetricDef[]): MetricTableGroup[] {
  return defs.map((def) => ({
    id: def.metricId,
    label: metricLabel(t, def),
    columns: def.fields.map((f) => ({
      id: f.name,
      label: fieldLabel(t, def, f.name),
      kind: f.kind,
      sortable: f.canSort,
    })),
  }));
}

// THE TABLE — one row per key the search (or the time spine) gave, a column group per chosen metric, whichever
// service serves it. Sorted from its headings, one column at a time; a period table also sorts by its period.
export default function ReportTable({
  groupBy,
  keys,
  defs,
  cells,
  labelOf,
  sort,
  onSortChange,
  isLoading,
}: {
  /** The group the keys are OF (the rows' own; see useRowLabels). */
  groupBy: TableGroup;
  keys: ReportKey[];
  defs: MetricDef[];
  cells: Record<string, Record<ReportKey, MetricBody>>;
  labelOf: (key: ReportKey) => string;
  sort: ReportSort | null;
  onSortChange: (sort: ReportSort) => void;
  isLoading: boolean;
}) {
  const { t } = useTranslation();

  return (
    <MetricTable
      rows={keys.map((key) => ({ key, label: labelOf(key) }))}
      groups={metricGroups(t, defs)}
      value={(key, metricId, field) => cells[metricId]?.[key]?.[field]}
      rowHeader={groupLabel(t, groupBy)}
      rowHeaderSortable={isTimeGroup(groupBy)}
      sort={tableSort(sort)}
      onSortChange={(next) => onSortChange(reportSort(next))}
      isLoading={isLoading}
      emptyText={t("analytics.report.empty.noRows")}
    />
  );
}
