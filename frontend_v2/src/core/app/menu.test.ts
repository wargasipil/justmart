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

const INVENTORY = [
  "inventory>",
  "/purchasing",
  "/inventory/suppliers",
  "/inventory/manufacturers",
  "/inventory/categories",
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
      "/products",
      ...INVENTORY,
      "/warehouses",
      "/customers",
      "/users",
      "/settings",
    ]);
  });

  it("puts Gudang under Inventori for the owner only, beside Pengaturan's Cabang @MENU-1", () => {
    const owner = buildMenu(t, { role: Role.OWNER, pack });
    const inv = owner.flatMap((g) => ("items" in g ? g.items : [])).find((i) => i.value === "inventory");
    expect(inv?.children?.map((c) => c.value)).toContain("/warehouses");
    const top = owner.flatMap((g) => ("items" in g ? g.items : [])).map((i) => i.value);
    expect(top).not.toContain("/warehouses");
    const admin = values(buildMenu(t, { role: Role.PHARMACIST, pack }));
    expect(admin).not.toContain("/warehouses");
    expect(admin).not.toContain("/settings");
  });



  it("gives the admin (PHARMACIST) the manager pages but no owner tools", () => {
    const v = values(buildMenu(t, { role: Role.PHARMACIST, pack }));
    expect(v).toEqual(["/", "/analytics", ...MONEY, "order>", "/pos", "/orders", "/shifts", "/products", ...INVENTORY, "/customers"]);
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
