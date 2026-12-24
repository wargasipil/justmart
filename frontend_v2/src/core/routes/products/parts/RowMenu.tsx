import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

export interface RowActions {
  // manage: the signed-in role may write the catalog (edit, archive).
  manage: boolean;
  open(p: Product): void;
  edit(p: Product): void;
  archive(p: Product): void;
  restore(p: Product): void;
}

// RowMenu is the "..." at the end of a product's row and card: open (the
// full page, "Buka halaman penuh": a row click may open the split view), edit,
// and archive (or restore, on an archived one) last, under a divider. The
// till only gets Open. A click on it does not open the row.
export function RowMenu({ p, actions }: { p: Product; actions: RowActions }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t("v2.products.row.menu", { name: p.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(p)}>
              <icons.openExternal />
              {t("v2.products.row.open")}
            </Menu.Item>
            {actions.manage && p.active && (
              <Menu.Item value="edit" onSelect={() => actions.edit(p)}>
                <icons.edit />
                {t("common.edit")}
              </Menu.Item>
            )}
            {actions.manage && <Menu.Separator />}
            {actions.manage && p.active && (
              <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(p)}>
                <ArchiveIcon />
                {t("common.archive")}
              </Menu.Item>
            )}
            {actions.manage && !p.active && (
              <Menu.Item value="restore" onSelect={() => actions.restore(p)}>
                <ArchiveRestoreIcon />
                {t("inventory.products.unarchive")}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
