import { FileText, Pill } from "lucide-react";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { coreMenu, PAGES } from "../../core/app/pages";
import type { Pack } from "../../core/pack/types";

// The pharmacy pack's menu side (pure data, no screens): its pages, menu,
// roles, brand and features. routes.tsx has its screens; pharmacyPack.tsx
// puts the two together.

const ALL = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER, Role.CASHIER] as const;

export const pages: Pack["pages"] = {
  // The catalog is "Obat" here.
  products: { ...PAGES.products, labelKey: "nav.medicines", icon: Pill },
  // Resep: owner, admin and apoteker write prescriptions (the kasir fills
  // them at the till through the cashier's own dialog).
  prescriptions: {
    path: "/prescriptions",
    labelKey: "nav.prescriptions",
    icon: FileText,
    roles: [Role.OWNER, Role.PHARMACIST, Role.APOTEKER],
    card: "F5",
  },
};

// Resep sits between Inventori and Pelanggan, as in the old sidebar.
export const menuLayout: Pack["menuLayout"] = coreMenu([{ page: "prescriptions" }]);

export const roles: Pack["roles"] = {
  assignable: ALL,
  groups: { staff: ALL, managers: [Role.OWNER, Role.PHARMACIST], till: [Role.CASHIER, Role.APOTEKER] },
  aliases: {},
};

export const brand: Pack["brand"] = { icon: Pill, favicon: "/favicon-pharmacy.svg", nameKey: "app.pharmacyName" };

export const features: Pack["features"] = { prescriptions: true, expiredLotsUnsellable: true };

// The apotek manual (/manual/apotek): Resep has its own page there.
export const manual: Pack["manual"] = { variant: "apotek", pages: { prescriptions: "resep" } };
