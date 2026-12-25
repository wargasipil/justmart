import { Role } from "@gen/auth_iface/v1/policy_pb";

// The users page's warning about roles this shop's type does not have (card
// BF2: it used to count Pelayan / Dapur too but always said "Apoteker ->
// Kasir"). Pure, tested in users.test.ts.

export interface OutOfPack {
  role: Role;
  count: number;
}

// outOfPackCounts counts the ACTIVE users per stored role the pack does not
// assign, in a fixed role order.
export function outOfPackCounts(users: readonly { role: Role; active: boolean }[], assignable: readonly Role[]): OutOfPack[] {
  const order = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER, Role.CASHIER, Role.WAITER, Role.KITCHEN];
  const by = new Map<Role, number>();
  for (const u of users) {
    if (u.active && !assignable.includes(u.role)) by.set(u.role, (by.get(u.role) ?? 0) + 1);
  }
  return order.filter((r) => by.has(r)).map((role) => ({ role, count: by.get(role)! }));
}

export interface OutOfPackLine {
  id: string;
  // text key under v2.users.* and its values
  key: "outOfPackAlias" | "outOfPackNone";
  count: number;
  role: Role;
  alias?: Role;
}

// outOfPackLines is one warning line per role: a role with an alias in this
// pack (a leftover Apoteker outside a pharmacy works as a Kasir) says what it
// works as; one without (a Pelayan / Dapur outside a restaurant) says the
// account can only open its profile, as the server treats it.
export function outOfPackLines(counts: readonly OutOfPack[], aliases: Partial<Record<Role, Role>>): OutOfPackLine[] {
  return counts.map(({ role, count }) => {
    const alias = aliases[role];
    return alias !== undefined
      ? { id: `outOfPack-${role}`, key: "outOfPackAlias", count, role, alias }
      : { id: `outOfPack-${role}`, key: "outOfPackNone", count, role };
  });
}
