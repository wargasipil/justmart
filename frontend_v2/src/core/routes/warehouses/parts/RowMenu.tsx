import { Button, chakra, IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, ChevronRightIcon, StarIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

export interface WarehouseActions {
  open(w: Warehouse): void;
  move(w: Warehouse): void;
  edit(w: Warehouse): void;
  makeMain(w: Warehouse): void;
  archive(w: Warehouse): void;
  unarchive(w: Warehouse): void;
}

// RowMenu is the "..." at the end of a row and of a phone card (the kit
// example's RowMenu): open, Pindahkan stok (phones, where the row has no fast
// button), Ubah, Jadikan gudang utama, and Arsipkan last, in red, under a
// divider (it asks first). The main warehouse cannot be made main again or
// archived; an archived one opens, edits and has Aktifkan lagi. A click does
// not open the row.
export function RowMenu({ w, actions, withMove = false }: { w: Warehouse; actions: WarehouseActions; withMove?: boolean }) {
  const { t } = useTranslation();
  const k = "v2.warehouses.";
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t(`${k}row.menu`, { name: w.name })}
          onClick={(e) => e.stopPropagation()}
          data-testid={`row-menu-${w.code}`}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="52" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(w)}>
              <ChevronRightIcon />
              {t(`${k}row.open`)}
            </Menu.Item>
            {withMove && w.active && (
              <Menu.Item value="move" onSelect={() => actions.move(w)}>
                <ArrowLeftRightIcon />
                {t(`${k}move`)}
              </Menu.Item>
            )}
            <Menu.Item value="edit" onSelect={() => actions.edit(w)}>
              <icons.edit />
              {t(`${k}row.edit`)}
            </Menu.Item>
            {!w.active && (
              <Menu.Item value="unarchive" onSelect={() => actions.unarchive(w)}>
                <ArchiveRestoreIcon />
                {t(`${k}row.unarchive`)}
              </Menu.Item>
            )}
            {w.active && !w.isDefault && (
              <>
                <Menu.Item value="main" onSelect={() => actions.makeMain(w)}>
                  <StarIcon />
                  {t(`${k}row.makeMain`)}
                </Menu.Item>
                <Menu.Separator />
                <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(w)}>
                  <ArchiveIcon />
                  {t(`${k}row.archive`)}
                </Menu.Item>
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

// RowEnd ends a desktop row: the fast button Pindahkan stok (active
// warehouses), then the "...".
export function RowEnd({ w, actions }: { w: Warehouse; actions: WarehouseActions }) {
  const { t } = useTranslation();
  return (
    <chakra.span display="flex" alignItems="center" justifyContent="flex-end" gap="1">
      {w.active && (
        <Button
          size="xs"
          variant="outline"
          aria-label={t("v2.warehouses.moveFrom", { name: w.name })}
          onClick={(e) => {
            e.stopPropagation();
            actions.move(w);
          }}
          data-testid={`move-${w.code}`}
        >
          <ArrowLeftRightIcon />
          {t("v2.warehouses.move")}
        </Button>
      )}
      <RowMenu w={w} actions={actions} />
    </chakra.span>
  );
}
