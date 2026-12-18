import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { User } from "@gen/user_iface/v1/users_pb";

import { displayName, roleKey } from "../../lib/roles";
import { usePack } from "../../pack/active";

// The role picker's choices, as the old frontend's useRoleOptions: the pack's
// roles (a pharmacy: Pemilik, Admin, Apoteker, Kasir; a shop: no Apoteker, the
// server refuses it there, roles.go rolesByMode), except that `include` keeps
// a person's current out-of-pack role visible instead of a blank.
const ORDER = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER, Role.CASHIER, Role.WAITER, Role.KITCHEN] as const;

export function useRoleOptions(include?: Role): { value: Role; label: string }[] {
  const { t } = useTranslation();
  const { roles } = usePack();
  return ORDER.filter((r) => roles.assignable.includes(r) || r === include).map((r) => ({
    value: r,
    label: roleName(t, r),
  }));
}

export const roleName = (t: TFunction, role: Role) => t(`dashboard.roles.${roleKey(role)}`);

// nameOf: the name, else the email's local part (a name is optional).
export const nameOf = (u: Pick<User, "name" | "email">) => displayName(u);

// initialsOf: first letters of the first two words of the name, skipping a
// title such as "apt." (copied from the kit example's words.ts).
export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter((w) => w !== "" && !w.endsWith("."))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

export const firstName = (name: string) => name.split(/\s+/).find((w) => w !== "" && !w.endsWith(".")) ?? name;

// dateOf: a unix-seconds timestamp as a JS Date.
export const dateOf = (unix: bigint | number) => new Date(Number(unix) * 1000);
