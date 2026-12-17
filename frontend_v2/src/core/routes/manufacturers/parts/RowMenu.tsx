import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, ChevronRightIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import type { RowActions } from "../actions";

// RowMenu is the "..." at the end of a row and of a phone card (kit guidelines
// section 5, "Actions"): open, edit, and archive last, in red, under a divider
// (it asks first). An archived manufacturer offers Restore there instead.
// Edit / archive / restore show for managers only. A click on it does not open
// the row.
export function RowMenu({ m, actions }: { m: Manufacturer; actions: RowActions }) {
  const { t } = useTranslation();
  const toggle = m.active ? actions.archive : actions.restore;
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t("v2.manufacturers.row.menu", { name: m.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(m)}>
              <ChevronRightIcon />
              {t("v2.manufacturers.row.open")}
            </Menu.Item>
            {actions.edit && (
              <Menu.Item value="edit" onSelect={() => actions.edit?.(m)}>
                <icons.edit />
                {t("common.edit")}
              </Menu.Item>
            )}
            {toggle && <Menu.Separator />}
            {toggle && m.active && (
              <Menu.Item value="archive" color="red.fg" onSelect={() => toggle(m)}>
                <ArchiveIcon />
                {t("common.archive")}
              </Menu.Item>
            )}
            {toggle && !m.active && (
              <Menu.Item value="restore" onSelect={() => toggle(m)}>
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
