import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArchiveRestoreIcon, ArrowLeftRightIcon, ChevronRightIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { MoneyAccount } from "../model";

import { K } from "../format";

export interface AccountActions {
  open(a: MoneyAccount): void;
  move(a: MoneyAccount): void;
  edit(a: MoneyAccount): void;
  archive(a: MoneyAccount): void;
  restore(a: MoneyAccount): void;
}

// AccountMenu is the "..." at the end of an account's row and card (kit
// guidelines, "Actions", rules 3 and 5): open, edit, and archive last, in
// red, under a divider (it asks first); an archived account offers Restore
// instead. On phones, where the row has no room for the fast button, Move
// money comes first. A click on it does not open the row. Admin
// (canWrite false) gets only Open.
export function AccountMenu({
  account,
  actions,
  withMove = false,
  canWrite = true,
}: {
  account: MoneyAccount;
  actions: AccountActions;
  withMove?: boolean;
  canWrite?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t(`${K}row.menu`, { name: account.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            {withMove && canWrite && account.active && (
              <Menu.Item value="move" onSelect={() => actions.move(account)}>
                <ArrowLeftRightIcon />
                {t(`${K}move`)}
              </Menu.Item>
            )}
            <Menu.Item value="open" onSelect={() => actions.open(account)}>
              <ChevronRightIcon />
              {t(`${K}row.open`)}
            </Menu.Item>
            {canWrite && (
              <>
                <Menu.Item value="edit" onSelect={() => actions.edit(account)}>
                  <icons.edit />
                  {t(`${K}row.edit`)}
                </Menu.Item>
                <Menu.Separator />
                {account.active ? (
                  <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(account)}>
                    <ArchiveIcon />
                    {t(`${K}row.archive`)}
                  </Menu.Item>
                ) : (
                  <Menu.Item value="restore" onSelect={() => actions.restore(account)}>
                    <ArchiveRestoreIcon />
                    {t(`${K}row.restore`)}
                  </Menu.Item>
                )}
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
