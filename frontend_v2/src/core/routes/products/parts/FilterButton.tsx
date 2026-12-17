import { Button, chakra, NativeSelect, Popover, Portal, RadioGroup, Stack, Text } from "@chakra-ui/react";
import { DatePicker, fromIsoDate, icons, toDateValue } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { categoryTree } from "../categories";
import type { ProductListFilter } from "../queries";

// The filters the panel sets (the search stays in the toolbar).
export type PanelFilter = Pick<ProductListFilter, "categoryId" | "opnameBefore" | "archived">;
export const noPanelFilter: PanelFilter = { categoryId: "", opnameBefore: "", archived: false };

export const filterCount = (f: PanelFilter) => (f.categoryId ? 1 : 0) + (f.opnameBefore ? 1 : 0) + (f.archived ? 1 : 0);

// FilterButton opens the small filter panel (kit example): the category (a
// whole group or one sub-category), active or archived, and "not counted
// since" (the old list's opname filter), then Reset and Apply. Every filter
// runs on the server.
export function FilterButton({
  filter,
  categories,
  onApply,
}: {
  filter: PanelFilter;
  categories: readonly Category[];
  onApply(f: PanelFilter): void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<PanelFilter>(filter);
  const count = filterCount(filter);
  const tree = categoryTree(categories);
  const opname = draft.opnameBefore ? fromIsoDate(draft.opnameBefore) : null;

  return (
    <Popover.Root
      open={open}
      onOpenChange={(e) => {
        setOpen(e.open);
        if (e.open) setDraft(filter);
      }}
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <icons.filter />
          {count > 0 ? t("v2.products.filter.buttonCount", { n: count }) : t("v2.products.filter.button")}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="80">
            <Popover.Header>
              <Popover.Title fontWeight="semibold">{t("v2.products.filter.title")}</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <Stack gap="4">
                <Stack gap="2">
                  <chakra.label htmlFor="prod-filter-category" textStyle="xs" fontWeight="semibold" color="ink.muted">
                    {t("v2.products.col.category")}
                  </chakra.label>
                  <NativeSelect.Root size="sm">
                    <NativeSelect.Field
                      id="prod-filter-category"
                      value={draft.categoryId}
                      onChange={(e) => setDraft((d) => ({ ...d, categoryId: e.target.value }))}
                    >
                      <option value="">{t("v2.products.filter.allCategories")}</option>
                      {tree.map(({ group, subs }) => (
                        <optgroup key={group.id} label={group.label}>
                          <option value={group.id}>{t("v2.products.filter.wholeGroup", { name: group.label })}</option>
                          {subs.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.label}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </NativeSelect.Field>
                    <NativeSelect.Indicator />
                  </NativeSelect.Root>
                </Stack>
                <RadioGroup.Root
                  colorPalette="brand"
                  size="sm"
                  value={draft.archived ? "archived" : "active"}
                  onValueChange={(e) => setDraft((d) => ({ ...d, archived: e.value === "archived" }))}
                  aria-label={t("v2.products.filter.status")}
                >
                  <Stack gap="2">
                    <Text textStyle="xs" fontWeight="semibold" color="ink.muted" aria-hidden>
                      {t("v2.products.filter.status")}
                    </Text>
                    {(["active", "archived"] as const).map((v) => (
                      <RadioGroup.Item key={v} value={v}>
                        <RadioGroup.ItemHiddenInput />
                        <RadioGroup.ItemIndicator />
                        <RadioGroup.ItemText>
                          {t(v === "active" ? "inventory.products.tabActive" : "inventory.products.tabArchived")}
                        </RadioGroup.ItemText>
                      </RadioGroup.Item>
                    ))}
                  </Stack>
                </RadioGroup.Root>
                <Stack gap="2">
                  <Text textStyle="xs" fontWeight="semibold" color="ink.muted">
                    {t("inventory.products.opnameBefore")}
                  </Text>
                  <DatePicker
                    value={opname ? toDateValue(opname) : null}
                    onValueChange={({ iso }) => setDraft((d) => ({ ...d, opnameBefore: iso ?? "" }))}
                    label={t("inventory.products.opnameBefore")}
                  />
                  <Text textStyle="xs" color="ink.muted">
                    {t("v2.products.filter.opnameHint")}
                  </Text>
                </Stack>
              </Stack>
            </Popover.Body>
            <Popover.Footer justifyContent="space-between">
              <Button size="sm" variant="ghost" onClick={() => setDraft(noPanelFilter)}>
                {t("v2.products.filter.reset")}
              </Button>
              <Button
                size="sm"
                colorPalette="brand"
                onClick={() => {
                  onApply(draft);
                  setOpen(false);
                }}
              >
                {t("v2.products.filter.apply")}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
