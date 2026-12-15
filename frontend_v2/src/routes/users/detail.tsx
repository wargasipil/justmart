import { type DetailActions, type DetailTabTree, icons } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { KeyRoundIcon, LayoutGridIcon, ShieldIcon, TicketIcon, UserCheckIcon, UserXIcon, WarehouseIcon } from "lucide-react";

import type { User } from "@gen/user_iface/v1/users_pb";

import type { UserActions } from "./useUserActions";

// A user's tabs and header actions (kit guidelines "Detail pages"). The kit
// example's History group (activity log) is gone: Justmart records no
// per-user activity the UI can read.
export function tabsOf(t: TFunction, warehouses: number | undefined): DetailTabTree {
  return [
    { value: "summary", label: t("v2.users.tab.summary"), icon: <LayoutGridIcon /> },
    {
      label: t("v2.users.tab.accessGroup"),
      tabs: [
        { value: "access", label: t("v2.users.tab.role"), icon: <ShieldIcon /> },
        { value: "warehouses", label: t("v2.users.tab.warehouses"), icon: <WarehouseIcon />, count: warehouses },
        { value: "password", label: t("v2.users.tab.password"), icon: <KeyRoundIcon /> },
      ],
    },
  ];
}

// headerActions: "Ubah peran" is the solid main action, "Ubah kata sandi" the
// outline one (an active account other than the owner's own); "..." holds
// the reset token, then Nonaktifkan (red, asks first) or Aktifkan.
export function headerActions(t: TFunction, u: User, a: UserActions): DetailActions {
  const self = a.isSelf(u);
  const canPassword = !self && u.active;
  return {
    main: { value: "edit", label: t("v2.users.row.edit"), icon: <icons.edit />, onSelect: () => a.edit(u) },
    others: canPassword
      ? [{ value: "password", label: t("users.changePassword"), icon: <KeyRoundIcon />, onSelect: () => a.setPassword(u) }]
      : [],
    more: [
      ...(canPassword
        ? [{ value: "token", label: t("v2.users.row.token"), icon: <TicketIcon />, onSelect: () => a.issueToken(u) }]
        : []),
      u.active
        ? {
            value: "deactivate",
            label: t("v2.users.row.deactivate"),
            icon: <UserXIcon />,
            destructive: true,
            onSelect: () => a.deactivate(u),
          }
        : { value: "activate", label: t("v2.users.row.activate"), icon: <UserCheckIcon />, onSelect: () => a.activate(u) },
    ],
  };
}
