import { Box, Flex, Spinner, Stack, Table, Text } from "@chakra-ui/react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import SortableColumnHeader from "./SortableColumnHeader";
import TableScroll from "./TableScroll";
import type { FieldKind } from "../lib/analytics/catalogue";
import { formatFigure } from "../lib/analytics/figures";

// THE METRIC TABLE — rows (days, products, cashiers…) × figure columns grouped under the metric they belong to. It is
// generic: the caller hands in the rows already ordered and named, the column groups, and a lookup for each cell; the
// table formats each figure by its STAT TYPE (lib/analytics/figures.ts: money as Rupiah, counts grouped, a ratio as a
// percentage, an absent figure as "—", never 0).
//
// Sorting is one column at a time and only on a `sortable` column: a click on a new column sorts it largest first, a
// second click flips it. The table reports the sort it wants; the caller sends it to the server (sorting a paged list
// on the client would re-order one page, not the list).
//
// Below `md` there are no columns: each row is a block — its name, then one line per figure, under a small heading per
// group when there are several — so a phone never scrolls sideways. The blocks follow the table in the DOM, so a
// desktop `getByText(...).first()` still finds the visible table.

export type MetricTableColumn = {
  /** Unique within its group (a metric's field name). */
  id: string;
  label: string;
  kind: FieldKind;
  sortable?: boolean;
};

export type MetricTableGroup = {
  /** Unique across the table (a metric id). */
  id: string;
  label: string;
  columns: MetricTableColumn[];
};

export type MetricTableRow = {
  key: string;
  /** The row's name, already resolved ("—" while it loads; never a raw id). */
  label: string;
};

/** The row header's own sort target (a period table sorts by its period). */
export const ROW_HEADER_SORT = "key";

/** The table's one sort: `<group id>|<column id>`, or ROW_HEADER_SORT. */
export type MetricTableSort = { column: string; dir: "asc" | "desc" };

export function metricColumnKey(groupId: string, columnId: string): string {
  return `${groupId}|${columnId}`;
}

/** The sort a header click asks for: a new column largest first, the sorted one flipped. */
export function nextMetricSort(current: MetricTableSort | null | undefined, column: string): MetricTableSort {
  return current?.column === column && current.dir === "desc" ? { column, dir: "asc" } : { column, dir: "desc" };
}

type Props = {
  rows: MetricTableRow[];
  groups: MetricTableGroup[];
  /** A cell's figure; undefined reads "—". */
  value: (rowKey: string, groupId: string, columnId: string) => number | undefined;
  /** The first column's header: what a row is (Day, Product…). */
  rowHeader: string;
  /** The rows can be sorted by the row header itself (a period table). */
  rowHeaderSortable?: boolean;
  sort?: MetricTableSort | null;
  /** Omit for a read-only table: no header is clickable. */
  onSortChange?: (next: MetricTableSort) => void;
  /** Renders a spinner instead of the rows. */
  isLoading?: boolean;
  /** What an empty table says. Default t("common.noResults"). */
  emptyText?: string;
};

export default function MetricTable({
  rows,
  groups,
  value,
  rowHeader,
  rowHeaderSortable,
  sort,
  onSortChange,
  isLoading,
  emptyText,
}: Props) {
  const { t, i18n } = useTranslation();
  const colSpan = 1 + groups.reduce((n, g) => n + g.columns.length, 0);
  const hasGroupRow = groups.length > 0;
  const { ref: groupRowRef, height: groupRowH } = useStickyRowHeight(hasGroupRow);
  const empty = emptyText ?? t("common.noResults");
  const fmt = (kind: FieldKind, v: number | undefined) => formatFigure(kind, v, i18n.language);
  const keySortable = !!rowHeaderSortable && !!onSortChange;

  const header = (label: string, column: string, sortable: boolean, align: "start" | "end") =>
    sortable && onSortChange ? (
      <SortableColumnHeader
        key={column}
        label={label}
        align={align}
        active={sort?.column === column}
        desc={sort?.dir !== "asc"}
        onClick={() => onSortChange(nextMetricSort(sort, column))}
      />
    ) : (
      <Table.ColumnHeader key={column} textAlign={align} whiteSpace="nowrap">
        {label}
      </Table.ColumnHeader>
    );

  return (
    <>
      <Box hideBelow="md">
        <TableScroll>
          <Table.Root
            size="sm"
            variant="line"
            stickyHeader
            data-testid="metric-table"
            // Chakra's stickyHeader pins EVERY header row to the same offset, so the field row would stick at 0 right ON
            // TOP of the metric row and the metric spans would vanish on scroll. Pin the metric row at 0 and push the
            // field row down by the metric row's MEASURED height (a constant is off by the collapsed border and drifts
            // with zoom or a translated label that wraps). The metric row takes the higher z-index so its rowSpan-ed
            // row-header cell paints over the field row.
            css={
              hasGroupRow
                ? {
                    "& thead tr:first-of-type": { zIndex: 2 },
                    "& thead tr:nth-of-type(2)": { top: `${groupRowH}px` },
                  }
                : undefined
            }
          >
            <Table.Header>
              {hasGroupRow && (
                <Table.Row ref={groupRowRef}>
                  {/* A sortable row header sits in the field row, beside the other sortable labels (its button could
                      not span both rows); the cell above it stays blank. */}
                  {keySortable ? (
                    <Table.ColumnHeader />
                  ) : (
                    <Table.ColumnHeader rowSpan={2}>{rowHeader}</Table.ColumnHeader>
                  )}
                  {groups.map((g) => (
                    <Table.ColumnHeader
                      key={g.id}
                      colSpan={g.columns.length}
                      textAlign="center"
                      whiteSpace="nowrap"
                      borderLeftWidth="1px"
                    >
                      {g.label}
                    </Table.ColumnHeader>
                  ))}
                </Table.Row>
              )}
              <Table.Row>
                {(!hasGroupRow || keySortable) && header(rowHeader, ROW_HEADER_SORT, keySortable, "start")}
                {groups.flatMap((g) =>
                  g.columns.map((c) => header(c.label, metricColumnKey(g.id, c.id), !!c.sortable, "end")),
                )}
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {isLoading && (
                <Table.Row>
                  <Table.Cell colSpan={colSpan}>
                    <Box p={6} textAlign="center">
                      <Spinner size="sm" />
                    </Box>
                  </Table.Cell>
                </Table.Row>
              )}
              {!isLoading &&
                rows.map((row) => (
                  <Table.Row key={row.key} data-row-key={row.key}>
                    {/* Bounded + ellipsised: the scroll area sets white-space:nowrap, so a long product name would
                        otherwise stretch the table and push every figure off the screen. */}
                    <Table.Cell maxW={LABEL_MAX_W} title={row.label}>
                      <Text truncate>{row.label}</Text>
                    </Table.Cell>
                    {groups.flatMap((g) =>
                      g.columns.map((c) => (
                        <Table.Cell
                          key={metricColumnKey(g.id, c.id)}
                          textAlign="end"
                          fontFamily="mono"
                          whiteSpace="nowrap"
                        >
                          {fmt(c.kind, value(row.key, g.id, c.id))}
                        </Table.Cell>
                      )),
                    )}
                  </Table.Row>
                ))}
              {!isLoading && rows.length === 0 && (
                <Table.Row>
                  <Table.Cell colSpan={colSpan}>
                    <Text color="fg.muted" textAlign="center" py={4}>
                      {empty}
                    </Text>
                  </Table.Cell>
                </Table.Row>
              )}
            </Table.Body>
          </Table.Root>
        </TableScroll>
      </Box>

      {/* The phone's form: one block per row. */}
      <Stack hideFrom="md" gap={0} data-testid="metric-table-blocks">
        {isLoading && (
          <Box p={6} textAlign="center">
            <Spinner size="sm" />
          </Box>
        )}
        {!isLoading && rows.length === 0 && (
          <Text color="fg.muted" textAlign="center" py={4}>
            {empty}
          </Text>
        )}
        {!isLoading &&
          rows.map((row) => (
            <Stack key={row.key} gap={1} py={3} borderBottomWidth="1px" borderColor="border" data-row-key={row.key}>
              <Text fontSize="sm" fontWeight="semibold" lineClamp={2}>
                {row.label}
              </Text>
              {groups.map((g) => (
                <Stack key={g.id} gap={0.5}>
                  {groups.length > 1 && (
                    <Text fontSize="xs" color="fg.muted" fontWeight="medium" pt={1}>
                      {g.label}
                    </Text>
                  )}
                  {g.columns.map((c) => (
                    <Flex key={c.id} justify="space-between" gap={3} fontSize="sm">
                      <Text color="fg.muted">{c.label}</Text>
                      <Text fontFamily="mono" whiteSpace="nowrap">
                        {fmt(c.kind, value(row.key, g.id, c.id))}
                      </Text>
                    </Flex>
                  ))}
                </Stack>
              ))}
            </Stack>
          ))}
      </Stack>
    </>
  );
}

/** Cap for the row-name column: a long product name is ellipsised instead of stretching the grid. */
const LABEL_MAX_W = "22rem";

/**
 * Live height of the metric (group) header row, used as the sticky offset for the field row beneath it. Measured
 * rather than assumed: the rendered height is the content PLUS the collapsed border, so any constant is off by a pixel
 * and drifts with font scaling, zoom, or a translated label that wraps. 0 while unmeasured / with no group row.
 */
function useStickyRowHeight(enabled: boolean) {
  const ref = useRef<HTMLTableRowElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) {
      setHeight(0);
      return;
    }
    const measure = () => setHeight(el.getBoundingClientRect().height);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled]);
  return { ref, height };
}
