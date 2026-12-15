import { describe, expect, it } from "vitest";
import type { MenuItem, MenuTree } from "@wargasipil/san-ui-kit";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { buildMenu } from "./menu";
import { pageFor } from "./pages";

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
    expect(values(buildMenu(t, { role: Role.OWNER, isPharmacy: false }))).toEqual([
      "/",
      "/analytics",
      ...MONEY,
      "order>",
      "/pos",
      "/orders",
      "/products",
      ...INVENTORY,
      "/warehouses",
      "/customers",
      "/users",
      "/settings",
    ]);
  });

  it("puts Gudang under Inventori for the owner only, beside Pengaturan's Cabang @MENU-1", () => {
    const owner = buildMenu(t, { role: Role.OWNER, isPharmacy: false });
    const inv = owner.flatMap((g) => ("items" in g ? g.items : [])).find((i) => i.value === "inventory");
    expect(inv?.children?.map((c) => c.value)).toContain("/warehouses");
    const top = owner.flatMap((g) => ("items" in g ? g.items : [])).map((i) => i.value);
    expect(top).not.toContain("/warehouses");
    const admin = values(buildMenu(t, { role: Role.PHARMACIST, isPharmacy: false }));
    expect(admin).not.toContain("/warehouses");
    expect(admin).not.toContain("/settings");
  });

  it("adds prescriptions only in pharmacy mode", () => {
    const retail = values(buildMenu(t, { role: Role.OWNER, isPharmacy: false }));
    const pharmacy = values(buildMenu(t, { role: Role.OWNER, isPharmacy: true }));
    expect(retail).not.toContain("/prescriptions");
    expect(pharmacy).toContain("/prescriptions");
  });

  it("calls the catalog Obat in pharmacy mode", () => {
    const find = (tree: MenuTree) =>
      tree.flatMap((g) => ("items" in g ? g.items : [])).find((i) => i.value === "/products")?.label;
    expect(find(buildMenu(t, { role: Role.CASHIER, isPharmacy: false }))).toBe("nav.products");
    expect(find(buildMenu(t, { role: Role.CASHIER, isPharmacy: true }))).toBe("nav.medicines");
  });

  it("gives the admin (PHARMACIST) the manager pages but no owner tools", () => {
    const v = values(buildMenu(t, { role: Role.PHARMACIST, isPharmacy: true }));
    expect(v).toEqual(["/", "/analytics", ...MONEY, "order>", "/pos", "/orders", "/products", ...INVENTORY, "/prescriptions", "/customers"]);
  });

  it("gives the cashier the till pages only, no separate Kinerja saya @DASH-8", () => {
    expect(values(buildMenu(t, { role: Role.CASHIER, isPharmacy: true }))).toEqual([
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

  it("gives the apoteker the till pages plus prescriptions, no separate Kinerja saya @DASH-8", () => {
    expect(values(buildMenu(t, { role: Role.APOTEKER, isPharmacy: true }))).toEqual([
      "/",
      "order>",
      "/pos",
      "/orders",
      "/products",
      // F3b: the till asks for stock (transfer requests) under Inventori.
      "inventory>",
      "/inventory/transfers",
      "/prescriptions",
      "/customers",
    ]);
  });

  it("shows nothing without a known role", () => {
    expect(buildMenu(t, { role: undefined, isPharmacy: false })).toEqual([]);
  });
});

describe("pageFor", () => {
  it("finds the page a URL belongs to", () => {
    expect(pageFor("/")).toBe("dashboard");
    expect(pageFor("/products/abc")).toBe("products");
    expect(pageFor("/my-performance")).toBe("myPerformance");
    expect(pageFor("/analytics/product")).toBe("analytics");
    expect(pageFor("/inventory/stocktake/1")).toBe("stocktake");
    expect(pageFor("/reports/notes")).toBe("notes");
    expect(pageFor("/reports/fixed-assets")).toBe("fixedAssets");
    expect(pageFor("/reports/tax")).toBe("tax");
    expect(pageFor("/productsx")).toBeUndefined();
    expect(pageFor("/nope")).toBeUndefined();
  });
});
