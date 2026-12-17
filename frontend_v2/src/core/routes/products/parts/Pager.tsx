import { ButtonGroup, chakra, HStack, IconButton, Pagination } from "@chakra-ui/react";
import { icons, pageRange, useT } from "@wargasipil/san-ui-kit";

export interface PagerProps {
  // 1-based, like the kit's table.
  page: number;
  pageSize: number;
  total: number;
  onPageChange(page: number): void;
}

// Pager is DataTable.Pagination for a SERVER-paginated list: the kit's part
// pages the rows it holds, while this list holds one page and the server's
// total. Same look and texts ("1–40 dari 95" and the page buttons).
// Candidate for a shared part: every v2 list pages on the server.
export function Pager({ page, pageSize, total, onPageChange }: PagerProps) {
  const { t } = useT();
  if (total === 0) return null;
  return (
    <Pagination.Root
      count={total}
      pageSize={pageSize}
      page={page}
      onPageChange={(e) => onPageChange(e.page)}
      translations={{
        rootLabel: t("table.pages"),
        prevTriggerLabel: t("table.prev"),
        nextTriggerLabel: t("table.next"),
        itemLabel: ({ page: p, totalPages }) =>
          t(totalPages > 1 && p === totalPages ? "table.lastPageItem" : "table.pageItem", { page: p }),
      }}
    >
      <HStack justify="space-between" gap="3" mt="3" wrap="wrap">
        <chakra.span textStyle="sm" color="ink.muted">
          {t("table.range", pageRange(page, pageSize, total))}
        </chakra.span>
        {total > pageSize && (
          <ButtonGroup variant="ghost" size="sm">
            <Pagination.PrevTrigger asChild>
              <IconButton aria-label={t("table.prev")}>
                <icons.previous />
              </IconButton>
            </Pagination.PrevTrigger>
            <Pagination.Items render={(p) => <IconButton variant={{ base: "ghost", _selected: "outline" }}>{p.value}</IconButton>} />
            <Pagination.NextTrigger asChild>
              <IconButton aria-label={t("table.next")}>
                <icons.next />
              </IconButton>
            </Pagination.NextTrigger>
          </ButtonGroup>
        )}
      </HStack>
    </Pagination.Root>
  );
}
