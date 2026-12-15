import { ButtonGroup, chakra, HStack, IconButton, Pagination } from "@chakra-ui/react";
import { icons, pageRange, useT } from "@wargasipil/san-ui-kit";

// ServerPager (copied from routes/users) is DataTable.Pagination for a server-paged list: the kit's
// table only pages rows it holds, so this draws the same "1–25 dari 40" and
// page buttons from the server's total. page is 1-based.
export function ServerPager({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange(page: number): void;
}) {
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
      }}
    >
      <HStack justify="space-between" mt="3" gap="3" wrap="wrap">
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
