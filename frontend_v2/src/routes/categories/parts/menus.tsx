import { Button, IconButton, Menu, Portal } from "@chakra-ui/react";
import { EmptyState, icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, ChevronRightIcon, FolderIcon, FolderPlusIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import type { RowActions } from "../actions";
import { isGroup } from "../tree";

// RowMenu is the "..." at the end of a category's row and card (kit guidelines
// section 5, "Actions"): open, edit, add a sub-category (active groups only),
// and archive last, in red, under a divider; an archived category offers
// Restore instead. Write items show for managers only.
export function RowMenu({ c, actions }: { c: Category; actions: RowActions }) {
  const { t } = useTranslation();
  const toggle = c.active ? actions.archive : actions.restore;
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t("v2.categories.row.menu", { name: c.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(c)}>
              <ChevronRightIcon />
              {t("v2.categories.row.open")}
            </Menu.Item>
            {actions.edit && c.active && (
              <Menu.Item value="edit" onSelect={() => actions.edit?.(c)}>
                <icons.edit />
                {t("common.edit")}
              </Menu.Item>
            )}
            {actions.addSub && c.active && isGroup(c) && (
              <Menu.Item value="addSub" onSelect={() => actions.addSub?.(c)}>
                <FolderPlusIcon />
                {t("v2.categories.row.addSub")}
              </Menu.Item>
            )}
            {toggle && <Menu.Separator />}
            {toggle && c.active && (
              <Menu.Item value="archive" color="red.fg" onSelect={() => toggle(c)}>
                <ArchiveIcon />
                {t("common.archive")}
              </Menu.Item>
            )}
            {toggle && !c.active && (
              <Menu.Item value="restore" onSelect={() => toggle(c)}>
                <ArchiveRestoreIcon />
                {t("common.unarchive")}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

export const optionalColumns = ["note", "count"] as const;
export type OptionalColumn = (typeof optionalColumns)[number];

export interface TableMenuProps {
  hidden: ReadonlySet<OptionalColumn>;
  onToggleColumn(column: OptionalColumn): void;
  archived: boolean;
  onArchivedChange(archived: boolean): void;
}

// TableMenu is the toolbar's "..." (kit guidelines section 6, rule 1): which
// columns show, and which categories (active or archived). The kit example's
// CSV export is left out (no export for categories in Justmart).
export function TableMenu({ hidden, onToggleColumn, archived, onArchivedChange }: TableMenuProps) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }} closeOnSelect={false}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" color="brand.fg" aria-label={t("v2.categories.list.more")}>
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="52">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel>{t("v2.categories.list.columns")}</Menu.ItemGroupLabel>
              {optionalColumns.map((c) => (
                <Menu.CheckboxItem key={c} value={c} checked={!hidden.has(c)} onCheckedChange={() => onToggleColumn(c)}>
                  {t(`v2.categories.col.${c}`)}
                  <Menu.ItemIndicator />
                </Menu.CheckboxItem>
              ))}
            </Menu.ItemGroup>
            <Menu.Separator />
            <Menu.RadioItemGroup value={archived ? "archived" : "active"} onValueChange={(e) => onArchivedChange(e.value === "archived")}>
              <Menu.ItemGroupLabel>{t("v2.categories.list.view")}</Menu.ItemGroupLabel>
              <Menu.RadioItem value="active" closeOnSelect>
                {t("v2.categories.list.viewActive")}
                <Menu.ItemIndicator />
              </Menu.RadioItem>
              <Menu.RadioItem value="archived" closeOnSelect>
                {t("v2.categories.list.viewArchived")}
                <Menu.ItemIndicator />
              </Menu.RadioItem>
            </Menu.RadioItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

// NoCategories shows when the shop has no category yet (kit guidelines
// section 6, rule 4), with Add for managers; the archived view says there is
// none archived.
export function NoCategories({ archived, onAdd }: { archived: boolean; onAdd?(): void }) {
  const { t } = useTranslation();
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>{archived ? <ArchiveIcon /> : <FolderIcon />}</EmptyState.Indicator>
      <EmptyState.Title>{t(archived ? "v2.categories.list.emptyArchived" : "v2.categories.list.empty")}</EmptyState.Title>
      {!archived && <EmptyState.Description>{t("v2.categories.list.emptyHint")}</EmptyState.Description>}
      {!archived && onAdd && (
        <EmptyState.Actions>
          <Button colorPalette="brand" onClick={onAdd}>
            <icons.add />
            {t("v2.categories.list.add")}
          </Button>
        </EmptyState.Actions>
      )}
    </EmptyState.Root>
  );
}
