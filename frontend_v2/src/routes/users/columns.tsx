import { chakra } from "@chakra-ui/react";
import { type Column, formatShortDate, type Lang, todayOf } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import { PersonCell, RoleBadge, UserStatusBadge } from "./parts/Identity";
import { RowMenu } from "./parts/RowMenu";
import type { UserActions } from "./useUserActions";
import { dateOf, nameOf, roleName } from "./words";

export type UserColumn = "name" | "role" | "added" | "status" | "actions";

// columnsOf gives the list's columns: picture + name with the email under it,
// the role badge, the day the account was made, the status and the "...".
// (The kit example's branch and last sign-in columns have no data in
// Justmart's ListUsers.) On phones a card shows the name, email and role, the
// status and the "...".
export function columnsOf(t: TFunction, lang: Lang, actions: UserActions, phone: boolean): Column<User, UserColumn>[] {
  const added = (u: User) => formatShortDate(todayOf(dateOf(u.createdAt)), lang);
  const status: Column<User, UserColumn> = {
    key: "status",
    header: t("v2.users.col.status"),
    value: (u) => (u.active ? 1 : 0),
    cell: (u) => <UserStatusBadge active={u.active} />,
    card: "badge",
  };
  const menu: Column<User, UserColumn> = {
    key: "actions",
    header: "",
    cell: (u) => <RowMenu u={u} actions={actions} />,
    sortable: false,
    width: "3rem",
    card: "badge",
  };
  if (phone) {
    return [
      {
        key: "name",
        header: t("users.name"),
        value: (u) => nameOf(u),
        cell: (u) => <PersonCell u={u} size="md" lines={[u.email, roleName(t, u.role)]} />,
        card: "title",
      },
      status,
      menu,
    ];
  }
  return [
    { key: "name", header: t("users.name"), value: (u) => nameOf(u), cell: (u) => <PersonCell u={u} lines={[u.email]} /> },
    { key: "role", header: t("users.role"), value: (u) => roleName(t, u.role), cell: (u) => <RoleBadge role={u.role} /> },
    {
      key: "added",
      header: t("v2.users.col.added"),
      value: (u) => Number(u.createdAt),
      cell: (u) => <chakra.span whiteSpace="nowrap">{added(u)}</chakra.span>,
      descFirst: true,
    },
    status,
    menu,
  ];
}
