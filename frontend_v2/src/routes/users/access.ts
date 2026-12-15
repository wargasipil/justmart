import { Role } from "@gen/auth_iface/v1/policy_pb";

import { ALL_ROLES, MANAGERS, TILL } from "../../lib/roles";

// What each Justmart role really may do: the read-only matrix of a user's
// "Peran & akses" tab. Every row is taken from the proto `allowed_roles` of
// the RPCs behind it (the server checks them on every request) and matches the
// menu roles in app/pages.ts. Rights follow the role: to change what someone
// may do, change their role.

const OWNER_ONLY = [Role.OWNER] as const;
const RX = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER] as const;

export interface Right {
  key: string;
  roles: readonly Role[];
  // only meaningful in a pharmacy shop (resep).
  pharmacy?: boolean;
}

export const RIGHTS: readonly Right[] = [
  // SaleService Start/AddItem/discounts/Complete/VoidSale (draft) — all four.
  { key: "sell", roles: ALL_ROLES },
  // ListSales / GetSale (order history) — all four.
  { key: "orders", roles: ALL_ROLES },
  // SaleService.RefundSale — managers.
  { key: "refund", roles: MANAGERS },
  // CustomerService.CreateCustomer — all; Update/Archive — managers.
  { key: "customerAdd", roles: ALL_ROLES },
  { key: "customerEdit", roles: MANAGERS },
  // common.CanSeeCost — every role reads the purchase cost.
  { key: "cost", roles: ALL_ROLES },
  // Create/Update/Archive product, images, price tiers, discounts, categories,
  // suppliers, manufacturers — managers.
  { key: "catalog", roles: MANAGERS },
  // PurchaseOrder / Receipt / Payment / Return services — managers.
  { key: "purchasing", roles: MANAGERS },
  // Batches, RecordMovement, stocktake sessions, transfers — managers.
  { key: "stock", roles: MANAGERS },
  // PrescriptionService Create/Update/Void — owner, admin, apoteker.
  { key: "prescriptions", roles: RX, pharmacy: true },
  // AnalyticsService — managers.
  { key: "analytics", roles: MANAGERS },
  // SaleService.GetMyPerformance — the till roles.
  { key: "myPerformance", roles: TILL },
  // Warehouse admin, settings, units, backups — owner.
  { key: "shop", roles: OWNER_ONLY },
  // UserService Create/UpdateUserRole/SetUserActive/reset — owner.
  { key: "users", roles: OWNER_ONLY },
];

export const can = (role: Role, right: Right) => right.roles.includes(role);

// matrixRoles are the matrix's columns: Apoteker only in a pharmacy shop, or
// when the person shown still holds that role from an earlier mode.
export function matrixRoles(isPharmacy: boolean, current: Role): Role[] {
  return ALL_ROLES.filter((r) => r !== Role.APOTEKER || isPharmacy || current === Role.APOTEKER);
}

// matrixRights drops the resep row outside pharmacy mode (unless the person is
// an Apoteker, whose distinct right it is).
export function matrixRights(isPharmacy: boolean, current: Role): Right[] {
  return RIGHTS.filter((r) => !r.pharmacy || isPharmacy || current === Role.APOTEKER);
}
