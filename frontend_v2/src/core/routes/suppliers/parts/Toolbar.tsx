import { Button, Checkbox, HStack, IconButton, Menu, Popover, Portal, Stack, Tag } from "@chakra-ui/react";
import { icons, useDataTable } from "@wargasipil/san-ui-kit";
import { ArchiveIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { type OptionalColumn, optionalColumns } from "../columns";

// The list toolbar's pieces (kit guidelines section 6, rule 1).

// FilterButton opens the small filter panel. The server can list active
// suppliers or active + archived ones (include_inactive), so the one filter
// is "show archived"; Reset and Apply as in the kit example.
export function FilterButton({ archived, onApply, title }: { archived: boolean; onApply(archived: boolean): void; title?: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(archived);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(e) => {
        setOpen(e.open);
        if (e.open) setDraft(archived);
      }}
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline">
          <icons.filter />
          {archived ? t("v2.suppliers.filter.count", { n: 1 }) : t("v2.suppliers.filter.button")}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="64">
            <Popover.Header>
              <Popover.Title fontWeight="semibold">{title ?? t("v2.suppliers.filter.title")}</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <Stack gap="2">
                <Checkbox.Root colorPalette="brand" checked={draft} onCheckedChange={(e) => setDraft(e.checked === true)}>
                  <Checkbox.HiddenInput />
                  <Checkbox.Control />
                  <Checkbox.Label>{t("common.showArchived")}</Checkbox.Label>
                </Checkbox.Root>
              </Stack>
            </Popover.Body>
            <Popover.Footer justifyContent="space-between">
              <Button size="sm" variant="ghost" onClick={() => setDraft(false)}>
                {t("v2.suppliers.filter.reset")}
              </Button>
              <Button
                size="sm"
                colorPalette="brand"
                onClick={() => {
                  onApply(draft);
                  setOpen(false);
                }}
              >
                {t("v2.suppliers.filter.apply")}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

// FilterChips show the filter that is on, removable, under the toolbar.
export function FilterChips({ archived, onClear }: { archived: boolean; onClear(): void }) {
  const { t } = useTranslation();
  if (!archived) return null;
  const label = t("v2.suppliers.filter.chipArchived");
  return (
    <HStack gap="2" mb="3" wrap="wrap">
      <Tag.Root size="lg" colorPalette="brand" variant="subtle" rounded="md">
        <Tag.Label>{label}</Tag.Label>
        <Tag.EndElement>
          <Tag.CloseTrigger aria-label={t("v2.suppliers.filter.remove", { name: label })} onClick={onClear} />
        </Tag.EndElement>
      </Tag.Root>
    </HStack>
  );
}

// ArchiveSelected archives the selected suppliers (asks first through
// onArchive) and clears the selection when that went through.
export function ArchiveSelected({ onArchive }: { onArchive(ids: string[]): Promise<boolean> }) {
  const { t } = useTranslation();
  const { selected, setSelected, view } = useDataTable();
  if (selected.size === 0 || view === "cards") return null;
  return (
    <Button
      size="sm"
      variant="outline"
      colorPalette="red"
      onClick={async () => {
        if (await onArchive([...selected].map(String))) setSelected(new Set());
      }}
    >
      <ArchiveIcon />
      {t("v2.suppliers.archive.selected", { n: selected.size })}
    </Button>
  );
}

// TableMenu is the toolbar's "..." on the right: which columns show.
export function TableMenu({ hidden, onToggle }: { hidden: ReadonlySet<OptionalColumn>; onToggle(c: OptionalColumn): void }) {
  const { t } = useTranslation();
  const label: Record<OptionalColumn, string> = {
    contact: t("v2.suppliers.list.contact"),
    orders: t("v2.suppliers.list.orders"),
    owed: t("v2.suppliers.list.owed"),
  };
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }} closeOnSelect={false}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" color="brand.fg" aria-label={t("v2.suppliers.list.more")}>
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel>{t("v2.suppliers.list.columns")}</Menu.ItemGroupLabel>
              {optionalColumns.map((c) => (
                <Menu.CheckboxItem key={c} value={c} checked={!hidden.has(c)} onCheckedChange={() => onToggle(c)}>
                  {label[c]}
                  <Menu.ItemIndicator />
                </Menu.CheckboxItem>
              ))}
            </Menu.ItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
