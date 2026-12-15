import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { ChevronRightIcon, KeyRoundIcon, TicketIcon, UserCheckIcon, UserXIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import type { UserActions } from "../useUserActions";
import { nameOf } from "../words";

// RowMenu is the "..." at the end of a row and card: open, change role, set
// password and reset token (not for the owner's own account — that lives on
// the profile page), then Nonaktifkan in red under a divider (it asks first),
// or Aktifkan for an inactive account. The row has no fast button.
export function RowMenu({ u, actions }: { u: User; actions: UserActions }) {
  const { t } = useTranslation();
  const self = actions.isSelf(u);
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t("v2.users.row.menu", { name: nameOf(u) })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="52" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(u)}>
              <ChevronRightIcon />
              {t("v2.users.row.open")}
            </Menu.Item>
            <Menu.Item value="edit" onSelect={() => actions.edit(u)}>
              <icons.edit />
              {t("v2.users.row.edit")}
            </Menu.Item>
            {!self && u.active && (
              <>
                <Menu.Item value="password" onSelect={() => actions.setPassword(u)}>
                  <KeyRoundIcon />
                  {t("users.changePassword")}
                </Menu.Item>
                <Menu.Item value="token" onSelect={() => actions.issueToken(u)}>
                  <TicketIcon />
                  {t("v2.users.row.token")}
                </Menu.Item>
              </>
            )}
            <Menu.Separator />
            {u.active ? (
              <Menu.Item value="deactivate" color="red.fg" onSelect={() => actions.deactivate(u)}>
                <UserXIcon />
                {t("v2.users.row.deactivate")}
              </Menu.Item>
            ) : (
              <Menu.Item value="activate" onSelect={() => actions.activate(u)}>
                <UserCheckIcon />
                {t("v2.users.row.activate")}
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
