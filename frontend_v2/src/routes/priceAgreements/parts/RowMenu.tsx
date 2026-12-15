import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, PencilIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { PriceAgreement } from "@gen/inventory_iface/v1/price_agreement_pb";

import { K } from "../words";

export interface AgrActions {
  edit(a: PriceAgreement): void;
  archive(a: PriceAgreement): void;
  restore(a: PriceAgreement): void;
}

// RowMenu is the "..." at a row's end: Ubah, then Arsipkan in red (asks
// first) on an active agreement, Pulihkan on an archived one.
export function RowMenu({ a, name, actions }: { a: PriceAgreement; name: string; actions: AgrActions }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t(`${K}row.menu`, { name })}
          onClick={(e) => e.stopPropagation()}
          data-testid={`row-menu-${a.id}`}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            {a.active && (
              <Menu.Item value="edit" onSelect={() => actions.edit(a)} data-testid="row-edit">
                <PencilIcon />
                {t(`${K}row.edit`)}
              </Menu.Item>
            )}
            {a.active ? (
              <>
                <Menu.Separator />
                <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(a)} data-testid="row-archive">
                  <ArchiveIcon />
                  {t(`${K}row.archive`)}
                </Menu.Item>
              </>
            ) : (
              <Menu.Item value="restore" onSelect={() => actions.restore(a)} data-testid="row-restore">
                <ArchiveRestoreIcon />
                {t(`${K}row.restore`)}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
