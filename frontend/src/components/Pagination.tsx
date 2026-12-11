import { Button, Flex, HStack, Text } from "@chakra-ui/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import EnumSelect from "./EnumSelect";
import { ALL_LIMIT, LOAD_MORE_STEP, PAGE_SIZE_OPTIONS } from "../lib/pagination";

// Shared list pagination control. Page is 0-based. Render it under any
// server-paginated table; pair it with usePageState (lib/pagination.ts).
//
// Two forms, switched purely by CSS breakpoint (like AppShell):
//   md+  — "Showing X–Y of N" + page-size select + Prev/Next.
//   phone — "Showing 1–Y of N" + a full-width "Load more", which keeps offset 0
//           and grows pageSize by LOAD_MORE_STEP so the loaded rows stay and
//           more are appended. The list's query must use keepPageData (every
//           List hook in queries/ does) or it blanks on each tap.
//
// Two ways to know where the list ends:
//   total     the List RPC's full count (every list page) → "Showing 26–50 of 137"
//   hasNext   NO TOTAL (the analytics report: its search reads limit + 1 and
//             never counts) → "Showing 26–50", Next and Load more while
//             another page follows. Pass the page's `rowCount` too: the last
//             page is usually short, and only the caller knows by how much.
export type PaginationProps = {
  page: number;
  pageSize: number;
  /** The list's full count. Omit it for a list that only says whether another page follows (`hasNext`). */
  total?: number;
  /** No-total mode: whether another page follows. */
  hasNext?: boolean;
  /** No-total mode: how many rows this page holds. */
  rowCount?: number;
  /**
   * The server's ceiling on one page, where Load more stops growing the page. Default ALL_LIMIT. In no-total mode,
   * Load more then steps to the next page instead, so the rest of the list stays reachable.
   */
  maxPageSize?: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  /**
   * The next rows are loading — pass the list query's `isPlaceholderData`.
   * Spins the Load more button so a tap on a slow connection isn't mistaken
   * for a dead button.
   */
  loading?: boolean;
};

export default function Pagination({
  page,
  pageSize,
  total,
  hasNext,
  rowCount,
  maxPageSize = ALL_LIMIT,
  onPageChange,
  onPageSizeChange,
  loading,
}: PaginationProps) {
  const { t } = useTranslation();
  const counted = total !== undefined;
  const start = page * pageSize;
  const to = counted ? Math.min(start + pageSize, total) : start + Math.max(rowCount ?? 0, 0);
  const from = to > start ? start + 1 : 0;
  const canPrev = page > 0;
  const canNext = counted ? to < total : hasNext === true;
  // A counted list stops at the cap (the server clamps a page there, so "more"
  // can't grow); a no-total one steps a page instead, as it has no other way on.
  const canGrow = to < maxPageSize;
  const canLoadMore = canNext && (canGrow || !counted);

  // Load more grows the page from the rows already shown; without a size
  // setter (or past the cap, in no-total mode) it steps forward a page.
  const loadMore = () =>
    onPageSizeChange && canGrow
      ? onPageSizeChange(Math.min(to + LOAD_MORE_STEP, maxPageSize))
      : onPageChange(page + 1);

  // A grown Load-more size (50, 75…) isn't a preset; keep it selectable so the
  // select doesn't render blank after a phone session widens to desktop.
  const sizes = PAGE_SIZE_OPTIONS.includes(pageSize as (typeof PAGE_SIZE_OPTIONS)[number])
    ? [...PAGE_SIZE_OPTIONS]
    : [...PAGE_SIZE_OPTIONS, pageSize].sort((a, b) => a - b);

  return (
    // One "Showing" line for both forms (a second copy would double every
    // getByText match); only the controls switch. column-reverse puts the
    // phone's Load more button above the count.
    <Flex
      direction={{ base: "column-reverse", md: "row" }}
      justify="space-between"
      align={{ base: "stretch", md: "center" }}
      pt={1}
      gap={2}
      wrap={{ md: "wrap" }}
    >
      <Text fontSize="sm" color="fg.muted" textAlign={{ base: "center", md: "start" }}>
        {counted
          ? t("common.pagination.showing", { from, to, total })
          : t("common.pagination.showingNoTotal", { from, to })}
      </Text>
      <HStack hideBelow="md" gap={2} wrap="wrap">
        {onPageSizeChange && (
          <EnumSelect
            size="sm"
            width="32"
            value={String(pageSize)}
            onChange={(v) => onPageSizeChange(Number(v))}
            items={sizes.map((n) => String(n))}
            itemToString={(s) => t("common.pagination.perPage", { count: Number(s) })}
            itemToValue={(s) => s}
          />
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={!canPrev}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={16} />
          {t("common.pagination.prev")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!canNext}
          onClick={() => onPageChange(page + 1)}
        >
          {t("common.pagination.next")}
          <ChevronRight size={16} />
        </Button>
      </HStack>
      {canLoadMore && (
        <Button
          hideFrom="md"
          size="sm"
          variant="outline"
          loading={loading}
          onClick={loadMore}
        >
          {t("common.pagination.loadMore")}
        </Button>
      )}
    </Flex>
  );
}
