import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { Role } from "@gen/auth_iface/v1/policy_pb";
import type { User } from "@gen/user_iface/v1/users_pb";

import { displayName, roleKey } from "../../lib/roles";
import { useBusinessMode } from "../../queries/settings";

// The role picker's choices, as the old frontend's useRoleOptions: every role
// (Pemilik, Admin, Apoteker, Kasir); Apoteker only in a pharmacy shop (the
// server refuses it in retail, roles.go rolesByMode), except that `include`
// keeps a person's current out-of-mode role visible instead of a blank.
const ORDER = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER, Role.CASHIER] as const;

export function useRoleOptions(include?: Role): { value: Role; label: string }[] {
  const { t } = useTranslation();
  const { isPharmacy } = useBusinessMode();
  return ORDER.filter((r) => r !== Role.APOTEKER || isPharmacy || r === include).map((r) => ({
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
