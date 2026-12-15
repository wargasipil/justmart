import { Button, Checkbox, HStack, IconButton, Menu, Popover, Portal, Tag } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

// The list toolbar's Filter button, its chips and the "..." menu (kit
// guidelines section 6, rule 1). The server can list active manufacturers or
// active + archived ones (include_inactive), so the status filter is one
// choice: show archived too.

export function FilterButton({ archived, onApply }: { archived: boolean; onApply(archived: boolean): void }) {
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
          {archived ? t("v2.manufacturers.filter.count", { n: 1 }) : t("v2.manufacturers.filter.button")}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="64">
            <Popover.Header>
              <Popover.Title fontWeight="semibold">{t("v2.manufacturers.filter.title")}</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <Checkbox.Root colorPalette="brand" checked={draft} onCheckedChange={(e) => setDraft(e.checked === true)}>
                <Checkbox.HiddenInput />
                <Checkbox.Control />
                <Checkbox.Label>{t("common.showArchived")}</Checkbox.Label>
              </Checkbox.Root>
            </Popover.Body>
            <Popover.Footer justifyContent="space-between">
              <Button size="sm" variant="ghost" onClick={() => setDraft(false)}>
                {t("v2.manufacturers.filter.reset")}
              </Button>
              <Button
                size="sm"
                colorPalette="brand"
                onClick={() => {
                  onApply(draft);
                  setOpen(false);
                }}
              >
                {t("v2.manufacturers.filter.apply")}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

export function FilterChips({ archived, onClear }: { archived: boolean; onClear(): void }) {
  const { t } = useTranslation();
  if (!archived) return null;
  const label = t("v2.manufacturers.filter.chip", { value: `${t("common.active")}, ${t("common.archived")}` });
  return (
    <HStack gap="2" mb="3" wrap="wrap">
      <Tag.Root size="lg" colorPalette="brand" variant="subtle" rounded="md">
        <Tag.Label>{label}</Tag.Label>
        <Tag.EndElement>
          <Tag.CloseTrigger aria-label={t("v2.manufacturers.filter.chipRemove", { name: label })} onClick={onClear} />
        </Tag.EndElement>
      </Tag.Root>
      <Button size="xs" variant="ghost" color="ink.muted" onClick={onClear}>
        {t("v2.manufacturers.filter.clearAll")}
      </Button>
    </HStack>
  );
}

export const optionalColumns = ["contact", "status"] as const;
export type OptionalColumn = (typeof optionalColumns)[number];

// TableMenu: which columns show. (The kit example's CSV export is left out:
// the old pabrik list has none and there is no export RPC for it.)
export function TableMenu({ hidden, onToggle }: { hidden: ReadonlySet<OptionalColumn>; onToggle(c: OptionalColumn): void }) {
  const { t } = useTranslation();
  const label = (c: OptionalColumn) => t(`v2.manufacturers.col.${c}`);
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }} closeOnSelect={false}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" color="brand.fg" aria-label={t("v2.manufacturers.more")}>
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel>{t("v2.manufacturers.columns")}</Menu.ItemGroupLabel>
              {optionalColumns.map((c) => (
                <Menu.CheckboxItem key={c} value={c} checked={!hidden.has(c)} onCheckedChange={() => onToggle(c)}>
                  {label(c)}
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
