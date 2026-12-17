import { Button, HStack, Tag } from "@chakra-ui/react";
import { formatShortDate, fromIsoDate, useT } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { categoryPath } from "../categories";
import { noPanelFilter, type PanelFilter } from "./FilterButton";

// FilterChips show the filters that are on, under the toolbar, each
// removable, with "Clear all". Nothing shows while no filter is on.
export function FilterChips({
  filter,
  categories,
  onChange,
}: {
  filter: PanelFilter;
  categories: readonly Category[];
  onChange(f: PanelFilter): void;
}) {
  const { t } = useTranslation();
  const { lang } = useT();
  const chips: { id: string; label: string; clear: PanelFilter }[] = [];
  if (filter.categoryId) {
    const value = categoryPath(categories, filter.categoryId);
    chips.push({ id: "category", label: t("v2.products.filter.chipCategory", { value }), clear: { ...filter, categoryId: "" } });
  }
  if (filter.archived) {
    chips.push({ id: "archived", label: t("inventory.products.tabArchived"), clear: { ...filter, archived: false } });
  }
  const opname = filter.opnameBefore ? fromIsoDate(filter.opnameBefore) : null;
  if (opname) {
    const value = formatShortDate(opname, lang);
    chips.push({ id: "opname", label: t("v2.products.filter.chipOpname", { value }), clear: { ...filter, opnameBefore: "" } });
  }
  if (chips.length === 0) return null;
  return (
    <HStack gap="2" mb="3" wrap="wrap" hideBelow="md">
      {chips.map((c) => (
        <Tag.Root key={c.id} size="lg" colorPalette="brand" variant="subtle" rounded="md">
          <Tag.Label>{c.label}</Tag.Label>
          <Tag.EndElement>
            <Tag.CloseTrigger aria-label={t("v2.products.filter.chipRemove", { name: c.label })} onClick={() => onChange(c.clear)} />
          </Tag.EndElement>
        </Tag.Root>
      ))}
      <Button size="xs" variant="ghost" color="ink.muted" onClick={() => onChange(noPanelFilter)}>
        {t("v2.products.filter.clearAll")}
      </Button>
    </HStack>
  );
}
