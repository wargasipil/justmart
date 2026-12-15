import { HStack, IconButton, Text } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

export interface PagerProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange(page: number): void;
}

// Pager pages a server-paginated list ("Showing 41–80 of 120", previous /
// next). The kit's DataTable.Pagination pages rows it already holds, so a
// list the server pages (limit / offset -> total) uses this instead.
// Nothing shows while everything fits on one page.
export function Pager({ page, pageSize, total, onPageChange }: PagerProps) {
  const { t } = useTranslation();
  if (total <= pageSize && page === 0) return null;
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  const last = Math.max(0, Math.ceil(total / pageSize) - 1);
  return (
    <HStack justify="space-between" mt="3" gap="2">
      <Text textStyle="sm" color="ink.muted" fontVariantNumeric="tabular-nums">
        {t("common.pagination.showing", { from, to, total })}
      </Text>
      <HStack gap="1">
        <IconButton
          size="sm"
          variant="outline"
          aria-label={t("common.pagination.prev")}
          disabled={page <= 0}
          onClick={() => onPageChange(page - 1)}
        >
          <icons.previous />
        </IconButton>
        <IconButton
          size="sm"
          variant="outline"
          aria-label={t("common.pagination.next")}
          disabled={page >= last}
          onClick={() => onPageChange(page + 1)}
        >
          <icons.next />
        </IconButton>
      </HStack>
    </HStack>
  );
}
