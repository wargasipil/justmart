import { Role } from "@gen/auth_iface/v1/policy_pb";
import { Store } from "lucide-react";

import { coreMenu } from "../../core/app/pages";
import type { Pack } from "../../core/pack/types";

// The retail pack's menu side (pure data, no screens): core's pages and menu
// as they are, the three shop roles, the store brand.

const ALL = [Role.OWNER, Role.PHARMACIST, Role.CASHIER] as const;

export const pages: Pack["pages"] = {};

export const menuLayout: Pack["menuLayout"] = coreMenu();

export const roles: Pack["roles"] = {
  assignable: ALL,
  groups: { staff: ALL, managers: [Role.OWNER, Role.PHARMACIST], till: [Role.CASHIER] },
  // No Apoteker in a shop: one left from a pharmacy works as a Kasir (the
  // server maps the role the same way) until the owner changes them.
  aliases: { [Role.APOTEKER]: Role.CASHIER },
};

export const brand: Pack["brand"] = { icon: Store, favicon: "/favicon.svg", nameKey: "app.name" };

export const features: Pack["features"] = { prescriptions: false, expiredLotsUnsellable: true };

// The toko manual (/manual/toko): the retail pack adds no pages of its own.
export const manual: Pack["manual"] = { variant: "toko", pages: {} };
