import type { ComponentType, ReactNode } from "react";
import type { RouteObject } from "react-router";

import type { Role } from "@gen/auth_iface/v1/policy_pb";
import type { NotificationItem } from "@wargasipil/san-ui-kit";
import type { Column } from "@wargasipil/san-ui-kit";

import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Sale, SaleItem } from "@gen/pos_iface/v1/sale_pb";

import type { MenuNode, PageDef } from "../app/pages";
import type { ColumnsArgs } from "../routes/orders/parts/rows";
import type { ChipRequest } from "../routes/orders/queries";

// The business pack contract (CLAUDE.md "Business packs"). The app is core
// (src/core: the shell and every shared page) plus EXACTLY ONE pack
// (src/business/<type>), chosen by the server's business type (config.yaml
// business.type). A pack may import core; core never imports a pack, and one
// pack never imports another (src/packs.test.ts enforces both). Another pack's
// routes are not in the router at all, so its URLs are "Halaman tidak
// ditemukan", and its code is a separate chunk that is never downloaded.
//
// A new business type fills this contract; it must never add a branch in core
// (no `isPharmacy`-style booleans): core asks the pack (its pages, glossary,
// roles, brand, features and slots) instead.

export type BusinessType = "pharmacy" | "retail" | "restaurant";

type Tree = Record<string, unknown>;

// The role groups pages and checks are written against. A pack decides which
// of its roles each group holds, so a new role (a restaurant's WAITER) is in
// a group only when its pack says so.
export type RoleGroup = "staff" | "managers" | "till";

export interface PackRoles {
  // The roles an owner may assign, in the order the app lists them.
  assignable: readonly Role[];
  // Who each group is in this pack.
  groups: Record<RoleGroup, readonly Role[]>;
  // A stored role this pack does not have, and the role it acts as (a user
  // left as Apoteker in a shop that is not a pharmacy works as a Kasir; the
  // server applies the same mapping).
  aliases: Partial<Record<Role, Role>>;
}

export interface PackBrand {
  // The browser tab icon: Justmart's one app icon (branding/) in every shop
  // type. The type's own glyph (pill, store, utensils) is only the catalog's
  // menu icon.
  favicon: string;
  // The brand name when the owner set no app title (a locale key).
  nameKey: string;
}

// What the pack sells and how: core screens ask these instead of the type.
export interface PackFeatures {
  // Resep: prescription-only products, the POS prescription gate and F5,
  // "Wajib scan resep", the customer's Resep tab, the Rx counts on dashboards.
  prescriptions: boolean;
  // Expired lots are held back from the sellable stock at the till (pharmacy
  // and retail both: CompleteSale never takes an expired lot, San 2026-12-15).
  expiredLotsUnsellable: boolean;
  // Recipes (the core recipe engine, card R2): HPP and food cost on the
  // catalog, the food cost target on a category. The restaurant pack.
  recipes?: boolean;
  // Bagi bayar (card R3): one bill paid in parts, Tunai + QRIS + Kartu
  // (CompleteSale's tenders; the server refuses them outside a restaurant).
  splitPayment?: boolean;
  // Open orders (card R3): with the shop's counter flow on "Bayar nanti" the
  // Kasir sends an order to the kitchen unpaid ("Kirim ke dapur") and keeps it
  // in a "Belum bayar" tab until it is paid; the Servis line follows the
  // service charge setting. Both settings sit in the pack's own Pengaturan
  // section. The restaurant pack.
  openOrders?: boolean;
}

// A section a pack adds to Pengaturan (the settings page is a registry).
// Core's sections are Umum, Cabang, Satuan, Pencetakan, Cadangan, Akses jarak
// jauh, Pembaruan; a pack's sections are appended to the group it names and
// open at ?section=<id>. The restaurant pack adds Servis & pembayaran (R3),
// later Meja & area, Dapur & printer, Saluran penjualan.
export interface PackSettingsSection {
  id: string;
  group: "shop" | "devices" | "system";
  // A text key (the pack's own: pack.<type>.*).
  labelKey: string;
  icon: ReactNode;
  render: () => ReactNode;
}

// A piece of a core screen a pack fills (a dashboard card, an order detail
// section ...). Core renders a slot only when the active pack fills it.
export interface PackSlot {
  id: string;
  render: () => ReactNode;
}

// A source of the bell's notifications a pack adds (card R8: the kitchen's
// "Siap" orders for the till and the managers). useNotes is a React hook: the
// bell calls every provider's hook on every render, in the pack's order.
// Each item's id is its read key (read per device, like core's items).
export interface PackBellProvider {
  id: string;
  useNotes(): { items: NotificationItem[]; loading?: boolean };
}

// A section a pack adds to the order detail page (card R8: the kitchen's
// tickets of the order, "Cetak ulang", Siap -> Diantar).
export interface PackOrderSection {
  id: string;
  render(sale: Sale): ReactNode;
}

// A chip a pack adds to Pesanan (card R10): its words (a pack text key) and
// what it adds to ListSales / GetSalesSummary.
export interface PackOrderChip {
  value: string;
  labelKey: string;
  request: ChipRequest;
  // A count above zero asks for action (amber, like core's "Belum lunas").
  action?: boolean;
}

export interface PackOrderList {
  // Status chips after core's "Semua" (a restaurant's "Belum bayar" = the
  // open orders); in the URL's ?q= like core's.
  chips?: readonly PackOrderChip[];
  // A second chip group: what kind of order (Di sini / Bawa pulang / Ojol),
  // ?k= in the URL, counted under the chosen status chip.
  kinds?: readonly PackOrderChip[];
  // The table's columns instead of core's, and its phone cards (args.phone);
  // given core's own column pieces (row menu, status badge, cashier names).
  columns?(args: ColumnsArgs): Column<Sale, string>[];
}

// What a guest picked for a dish in the Kasir's options dialog (card R6).
export interface PosOptionsPick {
  optionIds: string[];
  note: string;
  qty: number;
}

// The Kasir's options dialog (card R6, the restaurant pack): core opens it
// for a product with option groups (Product.optionGroups > 0) instead of
// adding one at once, and from a line's "Ubah". onSubmit resolves true when
// the cart took the pick (the dialog then closes).
export interface PosOptionsDialogProps {
  open: boolean;
  product: Product | null;
  // The selling unit's price, before options.
  unitPrice: bigint;
  // The line being changed ("Ubah"); null = a new line.
  line: SaleItem | null;
  onClose(): void;
  onSubmit(pick: PosOptionsPick): Promise<boolean>;
}

// The user manual of a pack (./user_manual, served at /manual): its build
// and the manual section of each of the pack's own pages (core's pages are in
// core/app/manual.ts). A pack without it has no Panduan and no "?".
export interface PackManual {
  // The build: /manual/<variant>/ ("apotek" | "toko").
  variant: string;
  // Page key -> "<manual page>" or "<manual page>#<section id>"; a key of a
  // core page replaces core's target.
  pages: Record<string, string>;
}

export interface Pack {
  type: BusinessType;
  // The pack's own pages (merged with core's PAGES; a pack page with a core
  // page's key replaces it).
  pages: Record<string, PageDef>;
  // Routes inside the Shell, per page key (core pages included when the pack
  // replaces one).
  routes: Record<string, RouteObject[]>;
  // Full-screen work routes beside the Shell (the Kasir at /pos), per page key.
  workRoutes: Record<string, RouteObject[]>;
  // The sidebar / phone drawer, in order.
  menuLayout: readonly (readonly MenuNode[])[];
  // The pack's own texts, merged into the app's translations when it loads
  // (deep, over core's): mostly its own keys (pack.<type>.*), plus core
  // texts the pack words its own way (core's are shop-neutral).
  locales: { en: Tree; id: Tree };
  // The nouns every `$t(glossary.*)` text nests (Produk / Obat ...).
  glossary: { en: Tree; id: Tree };
  roles: PackRoles;
  brand: PackBrand;
  features: PackFeatures;
  // The user manual (Panduan + the "?" on every page).
  manual?: PackManual;

  // Optional slots: core renders each only when the pack fills it. Pharmacy
  // and retail fill none today (their content is core's, switched by
  // `features`); the restaurant pack (R1) is the first to use them.
  settingsSections?: readonly PackSettingsSection[];
  // Appended below the dashboard (owner and cashier views alike).
  dashboardSections?: readonly PackSlot[];
  // The bell's extra notification sources (wired in core/app/Bell.tsx, card
  // R8: the restaurant's Siap orders).
  bellProviders?: readonly PackBellProvider[];
  // Sections below the order detail page's cards (wired in
  // core/routes/orders/OrderDetailPage.tsx, card R8: the kitchen tickets).
  orderDetailSections?: readonly PackOrderSection[];
  // Extra chips beside the order list's quick filters (wired in
  // core/routes/orders/OrdersPage.tsx, card R8: "Batal setelah ke dapur N",
  // which opens the restaurant's void log).
  orderListLinks?: readonly PackSlot[];
  // Pesanan's list the pack's way (card R10, mockup resto_orders_1): extra
  // status chips, a second chip group and its own desktop columns.
  orderList?: PackOrderList;
  // Declared so the contract is complete; core wires each one the first time a
  // pack fills it (R1): product form sections, product detail tabs.
  productFormSections?: readonly PackSlot[];
  productDetailTabs?: readonly PackSlot[];
  // The Kasir's options dialog (menu options, card R6). Without it the Kasir
  // adds a product at once, as it always did.
  posOptionsDialog?: ComponentType<PosOptionsDialogProps>;
}

// The pack loaders by business type, given to core by the app root
// (src/packs.ts): core only sees this shape, never a pack module.
export type PackLoaders = Partial<Record<BusinessType, () => Promise<Pack>>>;
