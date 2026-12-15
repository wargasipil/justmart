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
  Pill,
  Receipt,
  Repeat,
  Scale,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Tags,
  TrendingUp,
  Truck,
  UserRound,
  Users,
  Wallet,
  Warehouse,
  type LucideIcon,
} from "lucide-react";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { ALL_ROLES, MANAGERS, TILL } from "../lib/roles";

// Every page of the app in one list: the menu, the router and the role gates
// are all built from it, so they cannot drift apart. Roles and order follow
// the old frontend (frontend/src/main.tsx + components/sidebar/navItems.ts).
//
// `card` names the frontend_v2 card that builds the real screen; until then
// the route shows the "not in the new look yet" page.

export type Card = "F1" | "F2" | "F3" | "F4" | "F5" | "F6" | "F7" | "F8";

export interface PageDef {
  // menu value and URL; sub-pages (`/products/:id`) belong to the same entry.
  path: string;
  labelKey: string;
  // the catalog is "Obat" in pharmacy mode.
  pharmacyLabelKey?: string;
  icon: LucideIcon;
  pharmacyIcon?: LucideIcon;
  // no list = every signed-in role.
  roles?: readonly Role[];
  // only in the menu of a pharmacy shop (the route itself stays reachable,
  // as in the old frontend).
  pharmacyOnly?: boolean;
  card: Card;
}

const RX_ROLES = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER] as const;

export const PAGES = {
  dashboard: { path: "/", labelKey: "nav.dashboard", icon: LayoutDashboard, card: "F7" },
  analytics: { path: "/analytics", labelKey: "nav.analytics", icon: BarChart3, roles: MANAGERS, card: "F7" },
  // New in v2 (F6): the SAK EMKM financial statements, Aset tetap and Pajak
  // under "Laporan", and Kas & bank. The shop's money: managers only, like
  // the backend services (the writes are the owner's).
  balanceSheet: { path: "/reports/balance-sheet", labelKey: "v2.nav.balanceSheet", icon: Scale, roles: MANAGERS, card: "F6" },
  profitLoss: { path: "/reports/profit-loss", labelKey: "v2.nav.profitLoss", icon: TrendingUp, roles: MANAGERS, card: "F6" },
  cashFlow: { path: "/reports/cash-flow", labelKey: "v2.nav.cashFlow", icon: ArrowRightLeft, roles: MANAGERS, card: "F6" },
  equity: { path: "/reports/equity", labelKey: "v2.nav.equity", icon: PieChart, roles: MANAGERS, card: "F6" },
  notes: { path: "/reports/notes", labelKey: "v2.nav.notes", icon: BookOpenText, roles: MANAGERS, card: "F6" },
  fixedAssets: { path: "/reports/fixed-assets", labelKey: "v2.nav.fixedAssets", icon: Landmark, roles: MANAGERS, card: "F6" },
  tax: { path: "/reports/tax", labelKey: "v2.nav.tax", icon: Percent, roles: MANAGERS, card: "F6" },
  cashBank: { path: "/cash-bank", labelKey: "v2.nav.cashBank", icon: Wallet, roles: MANAGERS, card: "F6" },
  pos: { path: "/pos", labelKey: "nav.pos", icon: ShoppingCart, card: "F5" },
  orders: { path: "/orders", labelKey: "v2.nav.orders", icon: Receipt, roles: ALL_ROLES, card: "F5" },
  products: {
    path: "/products",
    labelKey: "nav.products",
    pharmacyLabelKey: "nav.medicines",
    icon: Package,
    pharmacyIcon: Pill,
    roles: ALL_ROLES,
    card: "F2",
  },
  purchasing: { path: "/purchasing", labelKey: "nav.purchasing", icon: Truck, roles: MANAGERS, card: "F4" },
  suppliers: { path: "/inventory/suppliers", labelKey: "inventory.tabs.suppliers", icon: Building2, roles: MANAGERS, card: "F2" },
  manufacturers: {
    path: "/inventory/manufacturers",
    labelKey: "inventory.manufacturers.title",
    icon: Factory,
    roles: MANAGERS,
    card: "F2",
  },
  // New in v2 (the old frontend has no categories): every role may READ them
  // (the product form/list show them), but the page manages them, so it is a
  // manager page like pemasok and pabrik.
  categories: {
    path: "/inventory/categories",
    labelKey: "v2.nav.categories",
    icon: Tags,
    roles: MANAGERS,
    card: "F2",
  },
  priceAgreements: {
    path: "/inventory/price-agreements",
    labelKey: "nav.priceAgreements",
    icon: Handshake,
    roles: MANAGERS,
    card: "F3",
  },
  batches: { path: "/inventory/batches", labelKey: "inventory.tabs.batches", icon: Boxes, roles: MANAGERS, card: "F3" },
  movements: { path: "/inventory/movements", labelKey: "inventory.tabs.movements", icon: ArrowLeftRight, roles: MANAGERS, card: "F3" },
  stocktake: { path: "/inventory/stocktake", labelKey: "inventory.tabs.stocktake", icon: ClipboardList, roles: MANAGERS, card: "F3" },
  // Every role: owner/admin move stock, cashier/apoteker ask for it (F3b).
  transfers: { path: "/inventory/transfers", labelKey: "inventory.tabs.transfers", icon: Repeat, roles: ALL_ROLES, card: "F3" },
  prescriptions: {
    path: "/prescriptions",
    labelKey: "nav.prescriptions",
    icon: FileText,
    roles: RX_ROLES,
    pharmacyOnly: true,
    card: "F5",
  },
  customers: { path: "/customers", labelKey: "nav.customers", icon: UserRound, roles: ALL_ROLES, card: "F2" },
  // Folded into the cashier's dashboard (design D8): not in the menu, its old
  // link opens the dashboard on 7 days.
  myPerformance: { path: "/my-performance", labelKey: "nav.myPerformance", icon: BarChart3, roles: TILL, card: "F7" },
  warehouses: { path: "/warehouses", labelKey: "nav.warehouses", icon: Warehouse, roles: [Role.OWNER], card: "F3" },
  users: { path: "/users", labelKey: "nav.users", icon: Users, roles: [Role.OWNER], card: "F2" },
  settings: { path: "/settings", labelKey: "nav.settings", icon: Settings, roles: [Role.OWNER], card: "F8" },
  profile: { path: "/profile", labelKey: "nav.profile", icon: UserRound, card: "F1" },
  // The bell's full list (phones open it from the bell); not in the menu.
  // Every role: a waiting transfer request reaches whoever may decide it (F3b).
  notifications: { path: "/notifications", labelKey: "v2.bell.title", icon: BellIcon, roles: ALL_ROLES, card: "F5" },
} as const satisfies Record<string, PageDef>;

export type PageKey = keyof typeof PAGES;

// The menu layout: top-level pages, parents with their pages, and a last
// group (owner tools). Same order as the old sidebar. Profile is not in the
// menu: it is the account button in the top bar and the bottom bar.
export type MenuNode =
  | { page: PageKey }
  | { parent: string; labelKey: string; icon: LucideIcon; pages: readonly PageKey[] };

export const MENU_LAYOUT: readonly (readonly MenuNode[])[] = [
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
    { parent: "order", labelKey: "v2.nav.order", icon: ShoppingBag, pages: ["pos", "orders"] },
    { page: "products" },
    {
      parent: "inventory",
      labelKey: "v2.nav.inventory",
      icon: Package,
      pages: [
        "purchasing",
        "suppliers",
        "manufacturers",
        "categories",
        "priceAgreements",
        "batches",
        "movements",
        "stocktake",
        "transfers",
        "warehouses",
      ],
    },
    { page: "prescriptions" },
    { page: "customers" },
  ],
  // Gudang sits under Inventori (design wh_1); Cabang in Pengaturan lists the
  // same warehouses.
  [{ page: "users" }, { page: "settings" }],
];

// pageFor returns the page a URL belongs to: the longest path that is the URL
// itself or a parent of it ("/products/abc" -> products). "/" only matches
// itself, or every URL would belong to the dashboard.
export function pageFor(pathname: string): PageKey | undefined {
  let best: PageKey | undefined;
  for (const [key, page] of Object.entries(PAGES) as [PageKey, PageDef][]) {
    const hit = page.path === "/" ? pathname === "/" : pathname === page.path || pathname.startsWith(`${page.path}/`);
    if (hit && (!best || page.path.length > PAGES[best].path.length)) best = key;
  }
  return best;
}
