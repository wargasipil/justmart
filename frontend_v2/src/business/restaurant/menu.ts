import { Ban, Boxes, ChefHat, FileText, LayoutGrid, Truck, Utensils, Wheat } from "lucide-react";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { CATALOG_GROUP, PAGES } from "../../core/app/pages";
import type { Pack } from "../../core/pack/types";

// The restaurant pack's menu side (pure data, no screens): its pages, menu,
// roles, brand and features. routes.tsx has its screens; restaurantPack.ts puts
// the two together. Decisions: the skill reference restaurant-pack.md.

// Front of house and managers. Pelayan (WAITER) and Dapur (KITCHEN) are
// in NO group: they never take money, and each has one screen of its own.
const STAFF = [Role.OWNER, Role.PHARMACIST, Role.CASHIER] as const;
const MANAGERS = [Role.OWNER, Role.PHARMACIST] as const;

export const pages: Pack["pages"] = {
  // "/" stays open to every role (it sends a Pelayan to Meja and Dapur to the
  // kitchen screen), but only the staff have Dasbor in their menu.
  dashboard: { ...PAGES.dashboard, menuRoles: "staff" },
  // The Kasir is the till's: never a Pelayan's (no money) nor the kitchen's.
  pos: { ...PAGES.pos, roles: "staff" },
  // "Pesanan" in the resto mockups (core: Riwayat pesanan).
  orders: { ...PAGES.orders, labelKey: "pack.restaurant.nav.orders" },
  // The catalog is "Menu" here, and lists only what is sold (ITEM).
  products: { ...PAGES.products, labelKey: "pack.restaurant.nav.menu", icon: Utensils },
  // Bahan baku: the ingredients (INGREDIENT), never shown at the Kasir;
  // managers only, like the Batch pages (decision 11).
  ingredients: {
    path: "/ingredients",
    labelKey: "pack.restaurant.nav.ingredients",
    icon: Wheat,
    roles: "managers",
    card: "F2",
  },
  // The Pelayan's home (tables, card R7) and the kitchen screen (KDS, card
  // R8): until those cards they say what comes there.
  // Meja (card R7): a work mode beside the Kasir for the till and managers,
  // the Pelayan's home.
  tables: { path: "/tables", labelKey: "pack.restaurant.nav.tables", icon: LayoutGrid, roles: [...STAFF, Role.WAITER], card: "F5" },
  // The kitchen screen (card R8): the Dapur role's home, and the staff may
  // open it too (a manager checking the pass, the till on a small kedai).
  // In the menu for the Dapur only (the mockups' sidebar has no Dapur); the
  // staff open it from Pengaturan > Dapur & printer.
  kitchen: {
    path: "/kitchen",
    labelKey: "pack.restaurant.nav.kitchen",
    icon: ChefHat,
    roles: [...STAFF, Role.KITCHEN],
    menuRoles: [Role.KITCHEN],
    card: "F5",
  },
  // "Batal setelah ke dapur" (card R8): EVERY role sees the void log. Not a
  // menu item: Pesanan's chip and the kitchen screen's "..." open it
  // (mockup resto_orders_1).
  voids: { path: "/voids", labelKey: "pack.restaurant.nav.voids", icon: Ban, roles: [...STAFF, Role.WAITER, Role.KITCHEN], menuRoles: [], card: "F5" },
};

// The sidebar of the resto mockups: Dasbor, Kasir, Pesanan, Menu, Bahan baku,
// Inventori, Pembelian, Pelanggan, Analitik, Laporan, Kas & bank; then
// Pengguna, Pengaturan. Meja and Dapur show only for their own roles.
export const menuLayout: Pack["menuLayout"] = [
  [
    { page: "kitchen" },
    { page: "dashboard" },
    { page: "pos" },
    { page: "tables" },
    { page: "orders" },
    { page: "shifts" },
    // Menu: the list (Daftar menu) and Kategori, like core's Produk (FB1).
    CATALOG_GROUP,
    { page: "ingredients" },
    {
      parent: "inventory",
      labelKey: "v2.nav.inventory",
      icon: Boxes,
      pages: ["batches", "movements", "stocktake", "transfers"],
    },
    {
      parent: "buying",
      labelKey: "pack.restaurant.nav.buying",
      icon: Truck,
      pages: ["purchasing", "suppliers", "supplierReturns", "priceAgreements", "manufacturers"],
    },
    { page: "customers" },
    { page: "analytics" },
    {
      parent: "reports",
      labelKey: "v2.nav.reports",
      icon: FileText,
      pages: ["balanceSheet", "profitLoss", "cashFlow", "equity", "notes", "fixedAssets", "tax"],
    },
    { page: "cashBank" },
  ],
  [{ page: "users" }, { page: "warehouses" }, { page: "settings" }],
];

export const roles: Pack["roles"] = {
  assignable: [Role.OWNER, Role.PHARMACIST, Role.CASHIER, Role.WAITER, Role.KITCHEN],
  groups: { staff: STAFF, managers: MANAGERS, till: [Role.CASHIER] },
  // A leftover Apoteker works as a Kasir (the server maps it the same way).
  aliases: { [Role.APOTEKER]: Role.CASHIER },
};

export const brand: Pack["brand"] = { icon: Utensils, favicon: "/favicon-restaurant.svg", nameKey: "app.name" };

// No prescriptions. Expired lots are never sold (the server refuses them in
// every pack); a restaurant's dishes and most ingredients carry no expiry.
export const features: Pack["features"] = {
  prescriptions: false,
  expiredLotsUnsellable: true,
  recipes: true,
  // Card R3: Bagi bayar and the Bayar nanti flow (Kirim ke dapur, Belum bayar).
  splitPayment: true,
  openOrders: true,
};
