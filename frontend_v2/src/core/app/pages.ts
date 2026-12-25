import {
  ArrowLeftRight,
  ArrowRightLeft,
  BarChart3,
  Bell as BellIcon,
  BookOpenText,
  Boxes,
  Building2,
  ClipboardList,
  Factory,
  FileText,
  Handshake,
  Landmark,
  LayoutDashboard,
  Package,
  Percent,
  PieChart,
  Receipt,
  Repeat,
  Scale,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Tags,
  TrendingUp,
  Truck,
  Undo2,
  UserRound,
  Users,
  Vault,
  Wallet,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import type { RoleGroup } from "../pack/types";

// Every CORE page of the app in one list (a business pack adds its own, see
// core/pack): the menu, the router and the role gates are all built from it,
// so they cannot drift apart. Roles and order follow the old frontend
// (frontend/src/main.tsx + components/sidebar/navItems.ts).
//
// `card` names the frontend_v2 card that builds the real screen; until then
// the route shows the "not in the new look yet" page.

export type Card = "F1" | "F2" | "F3" | "F4" | "F5" | "F6" | "F7" | "F8";

export interface PageDef {
  // menu value and URL; sub-pages (`/products/:id`) belong to the same entry.
  path: string;
  labelKey: string;
  icon: LucideIcon;
  // A role group (resolved by the active pack) or a list; none = every
  // signed-in role.
  roles?: RoleGroup | readonly Role[];
  // Who sees it in the menu, when fewer than may open it (none = `roles`).
  // A restaurant's Pelayan and Dapur may open "/" (it sends them to their own
  // screen) but have no Dasbor in their menu.
  menuRoles?: RoleGroup | readonly Role[];
  card: Card;
}

export const PAGES = {
  dashboard: { path: "/", labelKey: "nav.dashboard", icon: LayoutDashboard, card: "F7" },
  analytics: { path: "/analytics", labelKey: "nav.analytics", icon: BarChart3, roles: "managers", card: "F7" },
  // New in v2 (F6): the SAK EMKM financial statements, Aset tetap and Pajak
  // under "Laporan", and Kas & bank. The shop's money: managers only, like
  // the backend services (the writes are the owner's).
  balanceSheet: { path: "/reports/balance-sheet", labelKey: "v2.nav.balanceSheet", icon: Scale, roles: "managers", card: "F6" },
  profitLoss: { path: "/reports/profit-loss", labelKey: "v2.nav.profitLoss", icon: TrendingUp, roles: "managers", card: "F6" },
  cashFlow: { path: "/reports/cash-flow", labelKey: "v2.nav.cashFlow", icon: ArrowRightLeft, roles: "managers", card: "F6" },
  equity: { path: "/reports/equity", labelKey: "v2.nav.equity", icon: PieChart, roles: "managers", card: "F6" },
  notes: { path: "/reports/notes", labelKey: "v2.nav.notes", icon: BookOpenText, roles: "managers", card: "F6" },
  fixedAssets: { path: "/reports/fixed-assets", labelKey: "v2.nav.fixedAssets", icon: Landmark, roles: "managers", card: "F6" },
  tax: { path: "/reports/tax", labelKey: "v2.nav.tax", icon: Percent, roles: "managers", card: "F6" },
  cashBank: { path: "/cash-bank", labelKey: "v2.nav.cashBank", icon: Wallet, roles: "managers", card: "F6" },
  pos: { path: "/pos", labelKey: "nav.pos", icon: ShoppingCart, card: "F5" },
  orders: { path: "/orders", labelKey: "v2.nav.orders", icon: Receipt, roles: "staff", card: "F5" },
  // Buka / Tutup kasir (card R4, every business type): the shift history is
  // the managers'; a shift report opens for the till too (right after
  // closing, and from the Kasir's drawer menu).
  shifts: { path: "/shifts", labelKey: "v2.nav.shifts", icon: Vault, roles: "managers", card: "F5" },
  shiftReport: { path: "/shifts/report", labelKey: "v2.shifts.report.title", icon: Vault, roles: "staff", card: "F5" },
  // The catalog: "Produk" here; a pack may rename it (pharmacy: "Obat").
  products: {
    path: "/products",
    labelKey: "nav.products",
    icon: Package,
    roles: "staff",
    card: "F2",
  },
  purchasing: {
    path: "/purchasing",
    labelKey: "nav.purchasing",
    icon: Truck,
    roles: "managers",
    card: "F4",
  },
  suppliers: {
    path: "/inventory/suppliers",
    labelKey: "inventory.tabs.suppliers",
    icon: Building2,
    roles: "managers",
    card: "F2",
  },
  // Retur ke pemasok (card RT2): Pemilik + Admin, like the server.
  supplierReturns: {
    path: "/supplier-returns",
    labelKey: "v2.supplierReturns.title",
    icon: Undo2,
    roles: "managers",
    card: "F4",
  },
  manufacturers: {
    path: "/inventory/manufacturers",
    labelKey: "inventory.manufacturers.title",
    icon: Factory,
    roles: "managers",
    card: "F2",
  },
  // New in v2 (the old frontend has no categories): every role may READ them
  // (the product form/list show them), but the page manages them, so it is a
  // manager page like pemasok and pabrik. It sits under Produk / Obat (San's
  // v2.0.0 feedback, card FB1); the old /inventory/categories links redirect.
  categories: {
    path: "/products/categories",
    labelKey: "v2.nav.categories",
    icon: Tags,
    roles: "managers",
    card: "F2",
  },
  priceAgreements: {
    path: "/inventory/price-agreements",
    labelKey: "nav.priceAgreements",
    icon: Handshake,
    roles: "managers",
    card: "F3",
  },
  batches: { path: "/inventory/batches", labelKey: "inventory.tabs.batches", icon: Boxes, roles: "managers", card: "F3" },
  // The menu names a page with the page's own title (v2.1.1): "Mutasi stok"
  // and "Pindah stok", never the old tab words "Mutasi" / "Transfer".
  movements: { path: "/inventory/movements", labelKey: "v2.nav.movements", icon: ArrowLeftRight, roles: "managers", card: "F3" },
  stocktake: { path: "/inventory/stocktake", labelKey: "inventory.tabs.stocktake", icon: ClipboardList, roles: "managers", card: "F3" },
  // Every role: owner/admin move stock, cashier/apoteker ask for it (F3b).
  transfers: { path: "/inventory/transfers", labelKey: "v2.nav.transfers", icon: Repeat, roles: "staff", card: "F3" },
  customers: { path: "/customers", labelKey: "nav.customers", icon: UserRound, roles: "staff", card: "F2" },
  // Folded into the cashier's dashboard (design D8): not in the menu, its old
  // link opens the dashboard on 7 days.
  myPerformance: { path: "/my-performance", labelKey: "nav.myPerformance", icon: BarChart3, roles: "till", card: "F7" },
  warehouses: { path: "/warehouses", labelKey: "nav.warehouses", icon: Warehouse, roles: [Role.OWNER], card: "F3" },
  users: { path: "/users", labelKey: "nav.users", icon: Users, roles: [Role.OWNER], card: "F2" },
  settings: { path: "/settings", labelKey: "nav.settings", icon: Settings, roles: [Role.OWNER], card: "F8" },
  profile: { path: "/profile", labelKey: "nav.profile", icon: UserRound, card: "F1" },
  // The bell's full list (phones open it from the bell); not in the menu.
  // Every role: a waiting transfer request reaches whoever may decide it (F3b).
  notifications: { path: "/notifications", labelKey: "v2.bell.title", icon: BellIcon, roles: "staff", card: "F5" },
} as const satisfies Record<string, PageDef>;

// A page key: core's, or one a pack adds (pharmacy: "prescriptions").
export type CorePageKey = keyof typeof PAGES;
export type PageKey = string;

// The menu layout: top-level pages, parents with their pages, and a last
// group (owner tools). Same order as the old sidebar. Profile is not in the
// menu: it is the account button in the top bar and the bottom bar.
export type MenuNode =
  | { page: PageKey }
  | {
      parent: string;
      labelKey: string;
      icon: LucideIcon;
      pages: readonly PageKey[];
      // A group that stands for one page (Produk: its list + Kategori): the
      // group takes that page's label and icon (so a pack's "Obat" / "Menu"
      // names it), the page's own item in the group reads `homeLabelKey`
      // ("Daftar obat"), and a role that sees only that page gets the page
      // as a plain item, not a group of one.
      home?: PageKey;
      homeLabelKey?: string;
    };

// The Produk / Obat / Menu group: the catalog list and Kategori (card FB1).
export const CATALOG_GROUP: MenuNode = {
  parent: "catalog",
  labelKey: "nav.products",
  icon: Package,
  home: "products",
  homeLabelKey: "v2.nav.productList",
  pages: ["products", "categories"],
};

// coreMenu is the standard menu every pack starts from; `afterInventory` is
// where a pack puts its own top-level pages (pharmacy: Resep), between
// Inventori and Pelanggan as in the old sidebar.
export function coreMenu(afterInventory: readonly MenuNode[] = []): readonly (readonly MenuNode[])[] {
  return [
    [
      { page: "dashboard" },
      { page: "analytics" },
      {
        parent: "reports",
        labelKey: "v2.nav.reports",
        icon: FileText,
        pages: ["balanceSheet", "profitLoss", "cashFlow", "equity", "notes", "fixedAssets", "tax"],
      },
      { page: "cashBank" },
      {
        parent: "order",
        labelKey: "v2.nav.order",
        icon: ShoppingBag,
        pages: ["pos", "orders", "shifts"],
      },
      CATALOG_GROUP,
      {
        parent: "inventory",
        labelKey: "v2.nav.inventory",
        icon: Package,
        pages: ["purchasing", "suppliers", "supplierReturns", "manufacturers", "priceAgreements", "batches", "movements", "stocktake", "transfers"],
      },
      ...afterInventory,
      { page: "customers" },
    ],
    // Gudang sits with the owner's tools (San's v2.0.0 feedback, card FB1);
    // Cabang in Pengaturan lists the same warehouses.
    [{ page: "users" }, { page: "warehouses" }, { page: "settings" }],
  ];
}

// pagesOf is every page of a shop: core's plus its pack's (a pack page with a
// core key replaces that page, e.g. pharmacy's "Obat" catalog).
export function pagesOf(pack: { pages: Record<string, PageDef> }): Record<PageKey, PageDef> {
  return { ...PAGES, ...pack.pages };
}

// pageFor returns the page a URL belongs to: the longest path that is the URL
// itself or a parent of it ("/products/abc" -> products). "/" only matches
// itself, or every URL would belong to the dashboard.
export function pageFor(pages: Record<PageKey, PageDef>, pathname: string): PageKey | undefined {
  let best: PageKey | undefined;
  for (const [key, page] of Object.entries(pages)) {
    const hit = page.path === "/" ? pathname === "/" : pathname === page.path || pathname.startsWith(`${page.path}/`);
    if (hit && (!best || page.path.length > pages[best].path.length)) best = key;
  }
  return best;
}
