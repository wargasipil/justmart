import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { MenuItem, MenuTree } from "@wargasipil/san-ui-kit";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import * as pharmacy from "./business/pharmacy/menu";
import * as restaurant from "./business/restaurant/menu";
import * as retail from "./business/retail/menu";
import { buildMenu } from "./core/app/menu";
import { pageFor, pagesOf } from "./core/app/pages";
import { effectiveRole } from "./core/pack/active";
import { typeChange } from "./core/pack/typeChange";
import type { Pack } from "./core/pack/types";

// Business packs: the rules that keep them apart, and what each pack puts in
// the app. This file sits at the app root (src/), the one place allowed to
// know every pack.

const SRC = dirname(fileURLToPath(import.meta.url));

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

const rel = (p: string) => relative(SRC, p).split(sep).join("/");

// Every relative import of a file, resolved to a path under src/.
function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const specs = [...text.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)].map((m) => m[1]!);
  return specs.map((s) => rel(resolve(dirname(file), s)));
}

// The area a path under src/ belongs to: "core", "business/<type>", or "root".
function area(path: string): string {
  if (path.startsWith("core/") || path === "core") return "core";
  const m = /^business\/([^/]+)/.exec(path);
  return m ? `business/${m[1]}` : "root";
}

describe("pack isolation @PACK-7", () => {
  const files = sources(SRC).map((f) => ({ file: rel(f), imports: importsOf(f) }));

  it("core never imports a pack or the app root", () => {
    const bad = files
      .filter((f) => area(f.file) === "core")
      .flatMap((f) => f.imports.filter((i) => area(i) !== "core").map((i) => `${f.file} -> ${i}`));
    expect(bad).toEqual([]);
  });

  it("a pack imports core and itself, never another pack or the app root", () => {
    const bad = files
      .filter((f) => area(f.file).startsWith("business/"))
      .flatMap((f) => f.imports.filter((i) => area(i) !== "core" && area(i) !== area(f.file)).map((i) => `${f.file} -> ${i}`));
    expect(bad).toEqual([]);
  });

  it("core never names a pack's texts (pack.<type>.*), and a pack names only its own", () => {
    const keyUse = (f: string) => [...readFileSync(join(SRC, f), "utf8").matchAll(/["'`]pack\.([a-z]+)\./g)].map((m) => m[1]!);
    const bad: string[] = [];
    for (const { file } of files) {
      const a = area(file);
      for (const type of keyUse(file)) {
        if (a === "core" || (a.startsWith("business/") && a !== `business/${type}`)) bad.push(`${file}: pack.${type}.*`);
      }
    }
    expect(bad).toEqual([]);
  });

  it("every pack has a loader at the app root, restaurant included", () => {
    const root = readFileSync(join(SRC, "packs.ts"), "utf8");
    for (const type of readdirSync(join(SRC, "business"))) {
      expect(root).toContain(`./business/${type}/${type}Pack`);
    }
  });
});

const t = (k: string) => k;
const asPack = (m: typeof pharmacy | typeof retail | typeof restaurant, type: Pack["type"]) =>
  ({ type, pages: m.pages, menuLayout: m.menuLayout, roles: m.roles, features: m.features }) as unknown as Pack;
const pharmacyPack = asPack(pharmacy, "pharmacy");
const retailPack = asPack(retail, "retail");
const restaurantPack = asPack(restaurant, "restaurant");

function values(tree: MenuTree): string[] {
  const out: string[] = [];
  const walk = (item: MenuItem) => {
    if (item.children) item.children.forEach(walk);
    else out.push(item.value);
  };
  for (const node of tree) ("items" in node ? node.items : [node as MenuItem]).forEach(walk);
  return out;
}
const label = (tree: MenuTree, value: string) =>
  tree.flatMap((g) => ("items" in g ? g.items : [])).find((i) => i.value === value)?.label;

describe("what each pack adds @PACK-8", () => {
  it("only the pharmacy has Resep, between Inventori and Pelanggan; the retail shop has no such page", () => {
    const ph = values(buildMenu(t, { role: Role.OWNER, pack: pharmacyPack }));
    const rt = values(buildMenu(t, { role: Role.OWNER, pack: retailPack }));
    expect(ph.indexOf("/prescriptions")).toBe(ph.indexOf("/customers") - 1);
    expect(rt).not.toContain("/prescriptions");
    expect(pageFor(pagesOf(retailPack), "/prescriptions/new")).toBeUndefined();
    expect(pageFor(pagesOf(pharmacyPack), "/prescriptions/new")).toBe("prescriptions");
    // Everything else is the same menu.
    expect(ph.filter((v) => v !== "/prescriptions")).toEqual(rt);
  });

  it("calls the catalog Obat in a pharmacy and Produk in a shop", () => {
    expect(label(buildMenu(t, { role: Role.CASHIER, pack: pharmacyPack }), "/products")).toBe("nav.medicines");
    expect(label(buildMenu(t, { role: Role.CASHIER, pack: retailPack }), "/products")).toBe("nav.products");
  });

  it("the apoteker is a pharmacy role; one left in a shop works as a Kasir", () => {
    expect(pharmacy.roles.assignable).toContain(Role.APOTEKER);
    expect(retail.roles.assignable).not.toContain(Role.APOTEKER);
    expect(effectiveRole(pharmacyPack, Role.APOTEKER)).toBe(Role.APOTEKER);
    expect(effectiveRole(retailPack, Role.APOTEKER)).toBe(Role.CASHIER);
    expect(effectiveRole(retailPack, Role.OWNER)).toBe(Role.OWNER);
    const asKasir = values(buildMenu(t, { role: effectiveRole(retailPack, Role.APOTEKER), pack: retailPack }));
    expect(asKasir).toEqual(values(buildMenu(t, { role: Role.CASHIER, pack: retailPack })));
  });

  it("prescriptions and the expired-lot rule are pharmacy features", () => {
    expect(pharmacy.features).toEqual({ prescriptions: true, expiredLotsUnsellable: true });
    expect(retail.features).toEqual({ prescriptions: false, expiredLotsUnsellable: true });
  });
});

describe("after a business type change @PACK-15", () => {
  it("tells the owner once, from the type this browser saw last", () => {
    expect(typeChange(null, "retail")).toBeUndefined(); // first visit here
    expect(typeChange("retail", "retail")).toBeUndefined();
    expect(typeChange("pharmacy", "retail")).toEqual({ from: "pharmacy", to: "retail" });
    expect(typeChange("junk", "retail")).toBeUndefined();
  });
});

describe("the restaurant pack @RESTO-1", () => {
  const menu = (role: Role) => values(buildMenu(t, { role, pack: restaurantPack }));
  const REPORTS = [
    "/reports/balance-sheet",
    "/reports/profit-loss",
    "/reports/cash-flow",
    "/reports/equity",
    "/reports/notes",
    "/reports/fixed-assets",
    "/reports/tax",
  ];

  it("gives the owner the sidebar of the resto mockups", () => {
    expect(menu(Role.OWNER)).toEqual([
      "/",
      "/pos",
      // Meja (card R7): a work mode beside the Kasir.
      "/tables",
      "/orders",
      // Shift kasir (card R4, core): the managers' shift history.
      "/shifts",
      // FB1: Menu is a group of its list and Kategori.
      "/products",
      "/products/categories",
      "/ingredients",
      "/inventory/batches",
      "/inventory/movements",
      "/inventory/stocktake",
      "/inventory/transfers",
      "/purchasing",
      "/inventory/suppliers",
      "/supplier-returns",
      "/inventory/price-agreements",
      "/inventory/manufacturers",
      "/customers",
      "/analytics",
      ...REPORTS,
      "/cash-bank",
      "/users",
      "/warehouses",
      "/settings",
    ]);
    const tree = buildMenu(t, { role: Role.OWNER, pack: restaurantPack });
    expect(label(tree, "catalog")).toBe("pack.restaurant.nav.menu");
    expect(label(tree, "/ingredients")).toBe("pack.restaurant.nav.ingredients");
    expect(label(tree, "buying")).toBe("pack.restaurant.nav.buying");
    expect(menu(Role.OWNER)).not.toContain("/prescriptions");
  });

  it("puts Kategori under Menu and Gudang beside Pengguna and Pengaturan @MENU-6", () => {
    const items = buildMenu(t, { role: Role.OWNER, pack: restaurantPack }).flatMap((g) => ("items" in g ? g.items : []));
    const catalog = items.find((i) => i.value === "catalog");
    expect(catalog?.label).toBe("pack.restaurant.nav.menu");
    expect(catalog?.children?.map((c) => [c.value, c.label])).toEqual([
      ["/products", "v2.nav.productList"],
      ["/products/categories", "v2.nav.categories"],
    ]);
    const inv = items.find((i) => i.value === "inventory");
    expect(inv?.children?.map((c) => c.value)).not.toContain("/products/categories");
    expect(inv?.children?.map((c) => c.value)).not.toContain("/warehouses");
    const tree = buildMenu(t, { role: Role.OWNER, pack: restaurantPack });
    const last = tree[tree.length - 1]!;
    expect(("items" in last ? last.items : []).map((i) => i.value)).toEqual(["/users", "/warehouses", "/settings"]);
  });

  it("gives the Kasir the till, no Bahan baku and no money pages", () => {
    expect(menu(Role.CASHIER)).toEqual(["/", "/pos", "/tables", "/orders", "/products", "/inventory/transfers", "/customers"]);
  });

  it("gives the Pelayan only Meja and the kitchen only Dapur; neither gets the Kasir", () => {
    expect(menu(Role.WAITER)).toEqual(["/tables"]);
    expect(menu(Role.KITCHEN)).toEqual(["/kitchen"]);
    expect(pageFor(pagesOf(restaurantPack), "/ingredients")).toBe("ingredients");
    expect(pageFor(pagesOf(retailPack), "/ingredients")).toBeUndefined();
    expect(pageFor(pagesOf(retailPack), "/tables")).toBeUndefined();
  });

  it("assigns Pelayan and Dapur, never Apoteker (a leftover one is a Kasir)", () => {
    expect(restaurant.roles.assignable).toEqual([Role.OWNER, Role.PHARMACIST, Role.CASHIER, Role.WAITER, Role.KITCHEN]);
    expect(pharmacy.roles.assignable).not.toContain(Role.WAITER);
    expect(retail.roles.assignable).not.toContain(Role.KITCHEN);
    expect(effectiveRole(restaurantPack, Role.APOTEKER)).toBe(Role.CASHIER);
    expect(effectiveRole(restaurantPack, Role.WAITER)).toBe(Role.WAITER);
    expect(restaurant.features).toEqual({ prescriptions: false, expiredLotsUnsellable: true, recipes: true, splitPayment: true, openOrders: true });
  });
});
