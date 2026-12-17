import { ButtonGroup, chakra, HStack, IconButton, Pagination } from "@chakra-ui/react";
import { icons, pageRange, useT } from "@wargasipil/san-ui-kit";
import { WarehouseIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { activeWarehouseId } from "../../../lib/warehouse";
import { useMyWarehouses } from "../queries";
import { ChoiceMenu, type FilterGroup } from "./Filters";

// ServerPager is DataTable.Pagination for a server-paged list (the kit's
// table only pages the rows it holds): "1–40 dari 120" and the page buttons
// from the server's total. page is 1-based. (Same as users/parts/ServerPager.)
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
      translations={{ rootLabel: t("table.pages"), prevTriggerLabel: t("table.prev"), nextTriggerLabel: t("table.next") }}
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

// useWarehouseChoice is a page's own warehouse: it starts on `initial` (a
// link's warehouse) or the active one, and changing it never changes the
// shared active warehouse. `id` goes to the requests ("" = the active one,
// the server's fallback); `shown` is the warehouse the picker names.
export function useWarehouseChoice(initial?: string, onChange?: () => void) {
  const { t } = useTranslation();
  const list = useMyWarehouses();
  const [id, setId] = useState(() => initial || activeWarehouseId());
  const options = list.data ?? [];
  const shown = (id && options.find((o) => o.id === id)) || options.find((o) => o.isDefault) || options[0];
  const group: FilterGroup = {
    name: t("v2.stock.warehouse"),
    value: shown?.id ?? "",
    options: options.map((o) => ({ value: o.id, label: o.name })),
    noAny: true,
    onChange: (v) => {
      if (!v) return;
      setId(v);
      onChange?.();
    },
  };
  return { id, shown, group, many: options.length > 1 };
}

// WarehousePicker is the page toolbar's warehouse button (md and up; phones
// pick it in the filter sheet). Hidden when the user has one warehouse.
export function WarehousePicker({ group, many }: { group: FilterGroup; many: boolean }) {
  if (!many) return null;
  return <ChoiceMenu group={group} icon={<WarehouseIcon />} testId="warehouse-picker" />;
}
