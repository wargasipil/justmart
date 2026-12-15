import { Flex, IconButton, Text } from "@chakra-ui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { type Column, DataTable, type DataTableGroups, pageCount, pageRange, type RowKey, SanSkeleton, type SortState, useT } from "@wargasipil/san-ui-kit";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { QueryArea } from "../../../app/QueryArea";
import { PAGE_SIZE, type Paged } from "../queries";

interface ServerTableProps<T> {
  query: UseQueryResult<Paged<T>>;
  columns: readonly Column<T>[];
  rowKey(row: T): RowKey;
  // names the table for screen readers (the tab's label).
  label: string;
  page: number;
  onPageChange(page: number): void;
  empty: ReactNode;
  // server-side sort (only lists whose RPC sorts); without it the columns
  // are not sortable, since sorting one page of a longer list misleads.
  sort?: SortState | null;
  onSortChange?(sort: SortState | null): void;
  // rows under headings (the grosir ladder per unit), within the page.
  groups?: DataTableGroups<T>;
}

// ServerTable is a related list of the product page: one server page of rows
// in a kit DataTable (cards on phones), with a pager over the server's total
// (the kit's DataTable pages rows it already holds; these lists are paged by
// the server like the old tabs: limit/offset -> total).
export function ServerTable<T>(props: ServerTableProps<T>) {
  const { query, columns, rowKey, label, page, onPageChange, empty, sort, onSortChange, groups } = props;
  const cols = onSortChange ? columns : columns.map((c) => ({ ...c, sortable: false }));
  return (
    <QueryArea query={query} skeleton={<SanSkeleton shape="line" lines={6} />}>
      {(data) => (
        <>
          <DataTable.Root
            rows={data.rows}
            columns={cols}
            rowKey={rowKey}
            label={label}
            size="sm"
            pageSize={Math.max(PAGE_SIZE, data.rows.length)}
            loading={query.isPlaceholderData && query.isFetching}
            sort={sort}
            groups={groups}
            onSortChange={onSortChange ? ({ sort }) => onSortChange(sort) : undefined}
          >
            <DataTable.Table empty={empty} />
          </DataTable.Root>
          <Pager page={page} total={data.total} onPageChange={onPageChange} />
        </>
      )}
    </QueryArea>
  );
}

// Pager: "26–50 of 120" with previous / next, only when there is more than
// one page. Texts are the kit's own table texts.
function Pager({ page, total, onPageChange }: { page: number; total: number; onPageChange(p: number): void }) {
  const { t } = useT();
  const pages = pageCount(total, PAGE_SIZE);
  if (pages <= 1) return null;
  const range = pageRange(page, PAGE_SIZE, total);
  return (
    <Flex justify="flex-end" align="center" gap="2" mt="3">
      <Text textStyle="sm" color="ink.muted">
        {t("table.range", { from: range.from, to: range.to, total: range.total })}
      </Text>
      <IconButton
        size="sm"
        variant="outline"
        aria-label={t("table.prev")}
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        <ChevronLeftIcon />
      </IconButton>
      <IconButton
        size="sm"
        variant="outline"
        aria-label={t("table.next")}
        disabled={page >= pages}
        onClick={() => onPageChange(page + 1)}
      >
        <ChevronRightIcon />
      </IconButton>
    </Flex>
  );
}
