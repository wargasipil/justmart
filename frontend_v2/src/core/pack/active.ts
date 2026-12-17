import type { Role } from "@gen/auth_iface/v1/policy_pb";
import { BussinessType } from "@gen/settings_iface/v1/settings_pb";

import type { BusinessType, Pack, RoleGroup } from "./types";

// The active pack: set ONCE by the app root before the first render (it is
// chosen from the server's business type and never changes while the page
// lives; a changed type reloads the page, see core/app/PackGuard). A plain
// module value, not a context: the router, the menu and the auth layer all
// read it, and none of them can sit under a provider the router itself builds.
let active: Pack | undefined;

export function setActivePack(pack: Pack): void {
  active = pack;
}

// usePack returns the active pack. Named like a hook so screens read it the
// same way as the other app state, but it is a plain read.
export function usePack(): Pack {
  if (!active) throw new Error("no business pack loaded: the app root sets it before rendering");
  return active;
}

// loadedPack is the active pack, or undefined before the root set one (a
// test or story rendering a piece of core alone).
export function loadedPack(): Pack | undefined {
  return active;
}

// The proto's BussinessType for a pack type, and back. UNSPECIFIED (never
// set) is retail, as the server treats it.
export function typeOfCode(code: number | undefined): BusinessType {
  switch (code) {
    case BussinessType.PHARMACY_SHOP:
      return "pharmacy";
    case BussinessType.RESTAURANT:
      return "restaurant";
    default:
      return "retail";
  }
}

// effectiveRole is the role a user acts as in this pack: a role the pack does
// not have is mapped to its alias (a leftover Apoteker outside a pharmacy is a
// Kasir), like the server's interceptor does.
export function effectiveRole(pack: Pack, role: Role | undefined): Role | undefined {
  if (role === undefined) return role;
  return pack.roles.aliases[role] ?? role;
}

// rolesOf resolves a page's roles: a group name through the pack, or a list.
export function rolesOf(pack: Pack, roles: RoleGroup | readonly Role[] | undefined): readonly Role[] | undefined {
  if (roles === undefined) return undefined;
  return typeof roles === "string" ? pack.roles.groups[roles] : roles;
}
