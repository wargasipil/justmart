import { Button, HStack, Text } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

export interface PagerProps {
  // page is 0-based; total is the server's count of matching rows.
  page: number;
  pageSize: number;
  total: number;
  onPageChange(page: number): void;
}

// Pager (same as manufacturers/parts/Pager.tsx) pages a server-paginated list ("Menampilkan 1–25 dari 80" + Prev /
// Next). The kit's DataTable.Pagination pages rows it holds itself; these lists
// hold one server page, so the page count comes from the server's total.
// Hidden while everything fits on one page.
export function Pager({ page, pageSize, total, onPageChange }: PagerProps) {
  const { t } = useTranslation();
  if (total <= pageSize && page === 0) return null;
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <HStack justify="space-between" mt="3" gap="3" wrap="wrap">
      <Text textStyle="sm" color="ink.muted">
        {t("common.pagination.showing", { from, to, total })}
      </Text>
      <HStack gap="2">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onPageChange(page - 1)}>
          {t("common.pagination.prev")}
        </Button>
        <Button size="sm" variant="outline" disabled={to >= total} onClick={() => onPageChange(page + 1)}>
          {t("common.pagination.next")}
        </Button>
      </HStack>
    </HStack>
  );
}
