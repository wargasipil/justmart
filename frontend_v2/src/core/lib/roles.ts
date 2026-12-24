import { Role } from "@gen/auth_iface/v1/policy_pb";

// The four roles in the order the app lists them. UI names (locales
// dashboard.roles.*): OWNER = Pemilik, PHARMACIST = Admin, APOTEKER = Apoteker,
// CASHIER = Kasir.
export const ALL_ROLES = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER, Role.CASHIER] as const;
export const MANAGERS = [Role.OWNER, Role.PHARMACIST] as const;
export const TILL = [Role.CASHIER, Role.APOTEKER] as const;

// roleKey is the suffix under dashboard.roles.* for a role's display name.
export function roleKey(role: Role | undefined): string {
  switch (role) {
    case Role.OWNER:
      return "owner";
    case Role.PHARMACIST:
      return "pharmacist";
    case Role.CASHIER:
      return "cashier";
    case Role.APOTEKER:
      return "apoteker";
    // The restaurant's roles (only a restaurant assigns them).
    case Role.WAITER:
      return "waiter";
    case Role.KITCHEN:
      return "kitchen";
    default:
      return "unknown";
  }
}

// canSeeCost mirrors the backend's common.CanSeeCost: purchase cost is readable
// by every role. A named predicate (not `true`) so narrowing it again is one
// edit here and one on the server, where the redactors still run.
// It is NOT the write gate: see canManageProducts.
export function canSeeCost(role: Role | undefined): boolean {
  return role !== undefined && (ALL_ROLES as readonly Role[]).includes(role);
}

// canManageProducts gates catalog WRITE controls (create, import, edit,
// archive, image, price tiers, discounts): those RPCs are OWNER + PHARMACIST.
export function canManageProducts(role: Role | undefined): boolean {
  return role === Role.OWNER || role === Role.PHARMACIST;
}

// canPrintLabels mirrors PrintProductLabel(s)' allowed_roles: every shop role
// labels a shelf (a label carries only name, SKU and selling price).
export function canPrintLabels(role: Role | undefined): boolean {
  return role !== undefined && (ALL_ROLES as readonly Role[]).includes(role);
}

// canCreateCustomer mirrors CreateCustomer's allowed_roles: every shop role
// adds a customer (the Kasir does it from "Pilih pelanggan"); the
// restaurant's Pelayan and Dapur do not.
export function canCreateCustomer(role: Role | undefined): boolean {
  return role !== undefined && (ALL_ROLES as readonly Role[]).includes(role);
}

// canMoveStock gates moving stock between warehouses directly (CreateTransfer
// and the transfer list are OWNER + PHARMACIST). Everyone else may only ASK
// (transfer requests, open to every role; warehouse membership decides).
export function canMoveStock(role: Role | undefined): boolean {
  return role === Role.OWNER || role === Role.PHARMACIST;
}

// canManageMoney gates Keuangan's WRITE controls (Kas & bank, Kategori
// transaksi, Tutup buku): those RPCs are OWNER only. Admin (PHARMACIST)
// reads every money screen but gets no write buttons.
export function canManageMoney(role: Role | undefined): boolean {
  return role === Role.OWNER;
}

// hasRole reports whether `role` is in `allowed`; no list means every signed-in
// role.
export function hasRole(role: Role | undefined, allowed?: readonly Role[]): boolean {
  if (role === undefined || role === Role.UNSPECIFIED) return false;
  return !allowed || allowed.includes(role);
}

// displayName prefers the name and falls back to the email's local part.
export function displayName(user: { name?: string; email?: string }): string {
  const name = user.name?.trim();
  if (name) return name;
  return (user.email?.trim() ?? "").split("@")[0] ?? "";
}
