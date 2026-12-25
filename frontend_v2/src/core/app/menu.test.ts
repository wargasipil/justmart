import { describe, expect, it } from "vitest";
import type { MenuItem, MenuTree } from "@wargasipil/san-ui-kit";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import type { Pack } from "../pack/types";
import { buildMenu } from "./menu";
import { coreMenu, pageFor, PAGES } from "./pages";

// Core's menu logic with a pack made here (core tests never import a real
// pack; the pharmacy and retail menus are tested in src/packs.test.ts). It has
// core's pages and layout and the four roles of a pharmacy, without Resep.
const ALL = [Role.OWNER, Role.PHARMACIST, Role.APOTEKER, Role.CASHIER] as const;
const pack = {
  type: "retail",
  pages: {},
  menuLayout: coreMenu(),
  roles: {
    assignable: ALL,
    groups: { staff: ALL, managers: [Role.OWNER, Role.PHARMACIST], till: [Role.CASHIER, Role.APOTEKER] },
    aliases: {},
  },
} as unknown as Pack;

const t = (k: string) => k;

// values lists every page (leaf) in menu order; parents show as "parent>".
function values(tree: MenuTree): string[] {
  const out: string[] = [];
  const walk = (item: MenuItem) => {
    if (item.children) {
      out.push(`${item.value}>`);
      item.children.forEach(walk);
    } else out.push(item.value);
  };
  for (const node of tree) ("items" in node ? node.items : [node as MenuItem]).forEach(walk);
  return out;
}

// F6: the SAK EMKM statements, Aset tetap and Pajak under "Laporan", then
// Kas & bank (managers only).
const MONEY = [
  "reports>",
  "/reports/balance-sheet",
  "/reports/profit-loss",
  "/reports/cash-flow",
  "/reports/equity",
  "/reports/notes",
  "/reports/fixed-assets",
  "/reports/tax",
  "/cash-bank",
];

// FB1: Produk is a group of its list and Kategori.
const CATALOG = ["catalog>", "/products", "/products/categories"];

const INVENTORY = [
  "inventory>",
  "/purchasing",
  "/inventory/suppliers",
  "/supplier-returns",
  "/inventory/manufacturers",
  "/inventory/price-agreements",
  "/inventory/batches",
  "/inventory/movements",
  "/inventory/stocktake",
  "/inventory/transfers",
];

describe("buildMenu", () => {
  it("gives the owner every page except the till's own performance page", () => {
    expect(values(buildMenu(t, { role: Role.OWNER, pack }))).toEqual([
      "/",
      "/analytics",
      ...MONEY,
      "order>",
      "/pos",
      "/orders",
      "/shifts",
      ...CATALOG,
      ...INVENTORY,
      "/customers",
      "/users",
      "/warehouses",
      "/settings",
    ]);
  });

  it("puts Gudang in the owner's group beside Pengguna and Pengaturan, not under Inventori @MENU-1", () => {
    const owner = buildMenu(t, { role: Role.OWNER, pack });
    const inv = owner.flatMap((g) => ("items" in g ? g.items : [])).find((i) => i.value === "inventory");
    expect(inv?.children?.map((c) => c.value)).not.toContain("/warehouses");
    const last = owner[owner.length - 1]!;
    expect(("items" in last ? last.items : []).map((i) => i.value)).toEqual(["/users", "/warehouses", "/settings"]);
    const admin = values(buildMenu(t, { role: Role.PHARMACIST, pack }));
    expect(admin).not.toContain("/warehouses");
    expect(admin).not.toContain("/settings");
  });

  it("makes Produk a group of its list and Kategori; Inventori has no Kategori @MENU-2", () => {
    for (const role of [Role.OWNER, Role.PHARMACIST]) {
      const items = buildMenu(t, { role, pack }).flatMap((g) => ("items" in g ? g.items : []));
      const catalog = items.find((i) => i.value === "catalog");
      // The group takes the catalog page's label (a pack's "Obat" / "Menu").
      expect(catalog?.label).toBe("nav.products");
      expect(catalog?.children?.map((c) => [c.value, c.label])).toEqual([
        ["/products", "v2.nav.productList"],
        ["/products/categories", "v2.nav.categories"],
      ]);
      const inv = items.find((i) => i.value === "inventory");
      expect(inv?.children?.map((c) => c.value)).not.toContain("/products/categories");
      expect(items.map((i) => i.value)).not.toContain("/products");
    }
    // The till cannot open Kategori: Produk stays one plain item, not a group of one.
    const till = buildMenu(t, { role: Role.CASHIER, pack }).flatMap((g) => ("items" in g ? g.items : []));
    expect(till.find((i) => i.value === "/products")?.label).toBe("nav.products");
    expect(till.map((i) => i.value)).not.toContain("catalog");
    expect(pageFor(PAGES, "/products/categories")).toBe("categories");
    expect(pageFor(PAGES, "/products/categories/abc")).toBe("categories");
    expect(pageFor(PAGES, "/products/abc")).toBe("products");
  });

  it("gives the admin (PHARMACIST) the manager pages but no owner tools", () => {
    const v = values(buildMenu(t, { role: Role.PHARMACIST, pack }));
    expect(v).toEqual(["/", "/analytics", ...MONEY, "order>", "/pos", "/orders", "/shifts", ...CATALOG, ...INVENTORY, "/customers"]);
  });

  it("gives the cashier the till pages only, no separate Kinerja saya @DASH-8", () => {
    expect(values(buildMenu(t, { role: Role.CASHIER, pack }))).toEqual([
      "/",
      "order>",
      "/pos",
      "/orders",
      "/products",
      // F3b: the till asks for stock (transfer requests) under Inventori.
      "inventory>",
      "/inventory/transfers",
      "/customers",
    ]);
  });

  it("gives the apoteker the till pages, no separate Kinerja saya @DASH-8", () => {
    expect(values(buildMenu(t, { role: Role.APOTEKER, pack }))).toEqual([
      "/",
      "order>",
      "/pos",
      "/orders",
      "/products",
      // F3b: the till asks for stock (transfer requests) under Inventori.
      "inventory>",
      "/inventory/transfers",
      "/customers",
    ]);
  });

  it("shows nothing without a known role", () => {
    expect(buildMenu(t, { role: undefined, pack })).toEqual([]);
  });
});

describe("pageFor", () => {
  it("finds the page a URL belongs to", () => {
    expect(pageFor(PAGES, "/")).toBe("dashboard");
    expect(pageFor(PAGES, "/products/abc")).toBe("products");
    expect(pageFor(PAGES, "/my-performance")).toBe("myPerformance");
    expect(pageFor(PAGES, "/analytics/product")).toBe("analytics");
    expect(pageFor(PAGES, "/inventory/stocktake/1")).toBe("stocktake");
    expect(pageFor(PAGES, "/reports/notes")).toBe("notes");
    expect(pageFor(PAGES, "/reports/fixed-assets")).toBe("fixedAssets");
    expect(pageFor(PAGES, "/reports/tax")).toBe("tax");
    expect(pageFor(PAGES, "/productsx")).toBeUndefined();
    expect(pageFor(PAGES, "/nope")).toBeUndefined();
  });
});

// v2.1.1 (BF1): the menu names a stock page with the page's own title, in
// both languages: Mutasi stok and Pindah stok, never "Mutasi" / "Transfer".
describe("menu words = page titles", () => {
  it("Mutasi stok and Pindah stok read the same in the menu and on the page @MENU-7", async () => {
    const id = (await import("../locales/id.json")).default;
    const en = (await import("../locales/en.json")).default;
    const stockId = (await import("../routes/stock/texts.id.json")).default;
    const stockEn = (await import("../routes/stock/texts.en.json")).default;
    const trId = (await import("../routes/transfers/texts.id.json")).default;
    const trEn = (await import("../routes/transfers/texts.en.json")).default;
    expect(PAGES.movements.labelKey).toBe("v2.nav.movements");
    expect(PAGES.transfers.labelKey).toBe("v2.nav.transfers");
    expect(id.v2.nav.movements).toBe(stockId.mov.title);
    expect(id.v2.nav.transfers).toBe(trId.title);
    expect(en.v2.nav.movements).toBe(stockEn.mov.title);
    expect(en.v2.nav.transfers).toBe(trEn.title);
    expect([id.v2.nav.movements, id.v2.nav.transfers]).toEqual(["Mutasi stok", "Pindah stok"]);
  });
});
