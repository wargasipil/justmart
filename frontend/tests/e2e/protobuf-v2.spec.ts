import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Page, Request } from "@playwright/test";
import { expect, test as base } from "@playwright/test";

import { CATALOG_NOUN_RE, OWNER } from "./_helpers";

// The frontend moved from protobuf-es v1 / Connect-ES v1 to protobuf-es v2 /
// Connect-ES v2 (plain-object messages, createClient, create()/toJson()/
// fromJson()). No behaviour change is intended, so every test here pins
// behaviour the PREVIOUS build already had and must pass on both builds — it
// covers the paths the rest of the suite does not drive through the UI:
//
//   1. the transport's silent refresh on a 401 (one Refresh for a burst of
//      failed calls, retried with the new token) and the sign-out when the
//      refresh token is dead;
//   2. POS cart discount (Rp and %) + service fee + Print + refund;
//   3. product list paging/tabs and an edit whose price lands in the detail
//      tabs (batches, price history, restock log, movements, discounts);
//   4. the restock draft kept in localStorage (ProductUnit messages through
//      toJson/fromJson): a new one survives a reload, an OLD one written by the
//      v1 build still loads, a broken one is dropped without a crash; and the
//      receive (partial + full) and return dialogs;
//   6. settings (app title + branding cache), a warehouse switch carrying
//      X-Warehouse-Id, a transfer and a stocktake count driven through the UI;
//   8. a server validation token on its field, translated; not-found states;
//   9. no "$typeName" / "[object Object]" / "NaN" on any page.
//
// Setup goes through the Connect JSON API (it is not what is under test).

// ------------------------------------------------------------ console check --
// Same allowlist as _helpers.ts. A test that makes the server refuse a call on
// purpose declares it with expectRefusal(); only that RPC's failed resource
// load is tolerated (connect-go answers FailedPrecondition with HTTP 400 and
// AlreadyExists with 409, neither of which is in the shared allowlist).
const CONSOLE_NOISE = [
  "Your focus-trap needs to have at least one focusable element",
  "404 (Not Found)",
  "React Router Future Flag Warning",
  "401 (Unauthorized)",
  "412 (Precondition Failed)",
  "429 (Too Many Requests)",
];

const refusals = new WeakMap<Page, string[]>();

function expectRefusal(page: Page, rpc: string): void {
  refusals.get(page)?.push(rpc);
}

const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, testInfo) => {
    const allowed: string[] = [];
    refusals.set(page, allowed);
    const errors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() !== "error") return;
      const text = msg.text();
      if (CONSOLE_NOISE.some((n) => text.includes(n))) return;
      const url = msg.location().url ?? "";
      if (text.startsWith("Failed to load resource") && allowed.some((rpc) => url.includes(rpc))) return;
      errors.push(url ? `${text} (${url})` : text);
    });
    page.on("pageerror", (err) => errors.push(err.message ?? String(err)));
    await use(page);
    if (errors.length > 0 && testInfo.status === testInfo.expectedStatus) {
      throw new Error(`Unexpected console errors in ${testInfo.title}:\n  - ${errors.join("\n  - ")}`);
    }
  },
});

// ------------------------------------------------------------------- helpers --
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function api<T = Json>(page: Page, p: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  return (await page.evaluate(
    async ([pp, b, h]: readonly [string, unknown, Record<string, string>]) => {
      const token = localStorage.getItem("justmart_access_token");
      if (!token) throw new Error("no access token");
      const res = await fetch(`/api/${pp}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...h },
        body: JSON.stringify(b),
      });
      if (!res.ok) throw new Error(`${pp}: ${res.status} ${await res.text()}`);
      return (await res.json()) as unknown;
    },
    [p, body, headers] as const,
  )) as T;
}

const marker = () => String(Date.now()).slice(-9);
const money = (n: number) => new RegExp(`IDR\\s?${n.toLocaleString("en-US")}(?!\\d)`);

type Unit = { id: string; name: string; factor: string; isBase?: boolean };
type Seeded = { id: string; sku: string; name: string; units: Unit[]; batchId?: string; batchNumber?: string };

/** A product with tablet (base) + strip ×10 + box ×100, optionally with a lot in stock. */
async function seedProduct(
  page: Page,
  m: string,
  opts: { prefix?: string; price?: number; qty?: number; warehouseId?: string; cost?: number } = {},
): Promise<Seeded> {
  const prefix = opts.prefix ?? "PB2";
  const sku = `${prefix}-${m}`;
  const name = `${prefix} Med ${m}`;
  const res = await api<{ product: { id: string; units: Unit[] } }>(page, "inventory_iface.v1.ProductService/CreateProduct", {
    sku,
    name,
    unit: "tablet",
    unitPrice: String(opts.price ?? 1000),
    units: [
      { name: "strip", factor: "10", sellPrice: String((opts.price ?? 1000) * 9), sellable: true, purchasable: true },
      { name: "box", factor: "100", sellPrice: String((opts.price ?? 1000) * 80), sellable: true, purchasable: true },
    ],
  });
  const out: Seeded = { id: res.product.id, sku, name, units: res.product.units ?? [] };
  if (opts.qty) {
    const headers: Record<string, string> = opts.warehouseId ? { "X-Warehouse-Id": opts.warehouseId } : {};
    const batchNumber = `${prefix}-B-${m}`;
    const b = await api<{ batch: { id: string } }>(
      page,
      "inventory_iface.v1.BatchService/CreateBatch",
      {
        productId: out.id,
        batchNumber,
        expiryDate: "2099-12-31",
        costPrice: String(opts.cost ?? 400),
        initialQuantity: String(opts.qty),
      },
      headers,
    );
    out.batchId = b.batch.id;
    out.batchNumber = batchNumber;
  }
  return out;
}

async function seedSupplier(page: Page, m: string, prefix = "PB2"): Promise<{ id: string; code: string; name: string }> {
  const code = `${prefix}${m}`;
  const name = `${prefix} Supplier ${m}`;
  const r = await api<{ supplier: { id: string } }>(page, "inventory_iface.v1.SupplierService/CreateSupplier", { code, name });
  return { id: r.supplier.id, code, name };
}

async function seedWarehouse(page: Page, m: string): Promise<{ id: string; code: string; name: string }> {
  const code = `WPB${m}`;
  const name = `PB2 Gudang ${m}`;
  const r = await api<{ warehouse: { id: string } }>(page, "warehouse_iface.v1.WarehouseService/CreateWarehouse", { code, name });
  return { id: r.warehouse.id, code, name };
}

async function me(page: Page): Promise<{ id: string; email: string }> {
  return (await api<{ user: { id: string; email: string } }>(page, "user_iface.v1.AuthService/Me", {})).user;
}

type Settings = { lowStockThreshold?: number; appTitle?: string; businessType?: string; refundWindowDays?: number };

async function getSettings(page: Page): Promise<Settings> {
  return (await api<{ settings?: Settings }>(page, "settings_iface.v1.SettingsService/GetSettings", {})).settings ?? {};
}

async function putSettings(page: Page, s: Settings, patch: Settings): Promise<void> {
  const next = { ...s, ...patch };
  await api(page, "settings_iface.v1.SettingsService/UpdateSettings", {
    lowStockThreshold: next.lowStockThreshold ?? 0,
    appTitle: next.appTitle ?? "",
    // UNSPECIFIED leaves the mode unchanged, so restoring always names one.
    businessType:
      next.businessType && next.businessType !== "BUSSINESS_TYPE_UNSPECIFIED" ? next.businessType : "BUSSINESS_TYPE_RETAIL",
    refundWindowDays: next.refundWindowDays ?? 0,
  });
}

async function batchQty(page: Page, batchId: string, warehouseId: string): Promise<number> {
  const r = await api<{ batch: { currentQuantity?: string } }>(
    page,
    "inventory_iface.v1.BatchService/GetBatch",
    { id: batchId },
    { "X-Warehouse-Id": warehouseId },
  );
  return Number(r.batch.currentQuantity ?? 0);
}

/** The restock form: pick the supplier, check one product in the picker. */
async function startRestock(page: Page, supplierName: string, productName: string): Promise<void> {
  await page.getByPlaceholder("Select supplier").fill(supplierName);
  await page.waitForTimeout(700); // debounced SearchSuppliers
  await page.getByRole("option", { name: new RegExp(supplierName) }).click();
  await page.getByRole("button", { name: /^Add (product|medicine)$/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder(/Search by name or SKU/i).fill(productName);
  await page.waitForTimeout(700); // debounced ListProducts
  await dialog.getByRole("row", { name: new RegExp(productName) }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
}

/** First restock line: [0] product [1] unit [2] qty [3] cost [4] discount [5] derived [6] subtotal. */
function firstLineCells(page: Page) {
  return page.getByRole("table").getByRole("row").nth(1).getByRole("cell");
}

async function setFirstLineUnit(page: Page, unit: string): Promise<void> {
  await page.getByRole("table").locator('button[role="combobox"]').first().click();
  await page.getByRole("option", { name: unit, exact: true }).click();
}

const DRAFT_KEY = (userId: string) => `justmart_restock_draft:${userId}`;

// ---------------------------------------------------------------------- tests --
test.describe("protobuf-es v2 + Connect v2: the migration is invisible", () => {
  test("1. a forced 401 refreshes once, retries the calls with the new token and rotates both tokens; a dead refresh token signs out", async ({
    page,
  }) => {
    await page.goto("/");
    // A session of our own (not the shared storage state's), so rotating its
    // refresh token cannot revoke the family the rest of the suite runs on.
    const login = await page.evaluate(async (u: { email: string; password: string }) => {
      const res = await fetch("/api/user_iface.v1.AuthService/Login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: u.email, password: u.password }),
      });
      if (!res.ok) throw new Error(`login: ${res.status}`);
      return (await res.json()) as { accessToken: string; refreshToken: string };
    }, { email: OWNER.email, password: OWNER.password });
    expect(login.refreshToken).toBeTruthy();

    // The access token is rejected (as an expired one would be); the refresh
    // token is good.
    await page.evaluate((rt: string) => {
      localStorage.setItem("justmart_access_token", "expired.or.forged");
      localStorage.setItem("justmart_refresh_token", rt);
    }, login.refreshToken);

    const refreshCalls: Request[] = [];
    const rejected: string[] = [];
    const retriedWith: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith(".AuthService/Refresh")) refreshCalls.push(r);
      const auth = r.headers()["authorization"];
      if (r.url().includes("/api/") && auth && auth !== "Bearer expired.or.forged") retriedWith.push(r.url());
    });
    page.on("response", (r) => {
      if (r.status() === 401 && r.url().includes("/api/")) rejected.push(r.url());
    });

    await page.goto("/products");
    await expect(page.getByRole("heading", { name: CATALOG_NOUN_RE })).toBeVisible();
    await expect(page.getByText(/^Showing \d+–\d+ of \d+$/).first()).toBeVisible();
    await page.waitForLoadState("networkidle");

    expect(rejected.length, "several calls of the page were rejected with 401").toBeGreaterThan(1);
    expect(refreshCalls, "one Refresh for the whole burst").toHaveLength(1);
    // Every rejected call was retried with the new token.
    for (const u of new Set(rejected.filter((x) => !x.endsWith(".AuthService/Refresh")))) {
      expect(retriedWith, `retried: ${u}`).toContain(u);
    }
    const after = await page.evaluate(() => ({
      access: localStorage.getItem("justmart_access_token"),
      refresh: localStorage.getItem("justmart_refresh_token"),
    }));
    expect(after.access).not.toBe("expired.or.forged");
    expect(after.access?.split(".")).toHaveLength(3); // a JWT
    expect(after.refresh).toBeTruthy();
    expect(after.refresh, "the refresh token was rotated").not.toBe(login.refreshToken);
    // The new access token is a working one: a fresh page load needs no refresh.
    const before = refreshCalls.length;
    await page.goto("/orders");
    await expect(page.getByText(/^Showing \d+–\d+ of \d+$|No results/).first()).toBeVisible();
    expect(refreshCalls.length).toBe(before);

    // Dead refresh token: the refresh fails, both tokens are cleared, the
    // user lands on the sign-in page.
    await page.evaluate(() => {
      localStorage.setItem("justmart_access_token", "expired.or.forged");
      localStorage.setItem("justmart_refresh_token", "revoked-or-unknown");
    });
    await page.goto("/products");
    await page.waitForURL((u) => u.pathname.endsWith("/login"));
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    const cleared = await page.evaluate(() => ({
      access: localStorage.getItem("justmart_access_token"),
      refresh: localStorage.getItem("justmart_refresh_token"),
    }));
    expect(cleared).toEqual({ access: null, refresh: null });
  });

  test("2. POS: a cart discount in Rp then in %, a service fee, complete, receipt, Print, order page and refund", async ({ page }) => {
    const m = marker();
    await page.goto("/");
    const settings = await getSettings(page);
    const p = await seedProduct(page, m, { prefix: "PB2POS", price: 30000, qty: 10 });
    try {
      // The service fee (biaya jasa) is a pharmacy-mode control.
      await putSettings(page, settings, { businessType: "BUSSINESS_TYPE_PHARMACY_SHOP" });
      await page.goto("/pos");
      await page.waitForLoadState("networkidle");
      await page.getByPlaceholder(/search (medicine|product)|cari/i).fill(p.sku);
      await page.waitForTimeout(400);
      await page.getByText(p.name).first().click();
      // One search row per selling unit (tablet / strip / box) + the cart line.
      await expect(page.getByText(/^1 items?$/)).toBeVisible();

      const totalRow = page.getByText("TOTAL", { exact: true }).locator("..");
      await expect(totalRow).toContainText(money(30000));

      // Rp discount 2,000.
      const discount = page.getByRole("textbox", { name: "Discount", exact: true });
      await discount.fill("2000");
      await discount.press("Tab");
      await expect(page.getByText(/^-IDR\s?2,000$/)).toBeVisible();
      // Service fee 1,500.
      const fee = page.getByRole("textbox", { name: "Service fee", exact: true });
      await fee.fill("1500");
      await fee.press("Tab");
      await expect(totalRow).toContainText(money(29500)); // 30,000 − 2,000 + 1,500

      // Switch the discount to percent: 10 % of 30,000 = 3,000.
      await page.getByText("Discount", { exact: true }).locator("..").getByRole("combobox").click();
      await page.getByRole("option", { name: "Percent", exact: true }).click();
      const pct = page.getByRole("spinbutton", { name: "Discount", exact: true });
      await pct.fill("10");
      await pct.press("Tab");
      await expect(page.getByText(/^-IDR\s?3,000$/)).toBeVisible();
      await expect(totalRow).toContainText(money(28500));

      await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill("30000");
      await page.keyboard.press("F8");
      const receipt = page.getByRole("dialog");
      await expect(receipt).toBeVisible({ timeout: 5000 });
      await expect(receipt.getByText(p.name)).toBeVisible();
      const row = (label: string) => receipt.getByText(label, { exact: true }).locator("..");
      await expect(row("Subtotal")).toContainText(money(30000));
      await expect(row("Discount")).toContainText(/-IDR\s?3,000/);
      await expect(row("Service fee")).toContainText(money(1500));
      await expect(row("TOTAL")).toContainText(money(28500));
      await expect(row("Paid")).toContainText(money(30000));
      await expect(row("Change")).toContainText(money(1500));

      // Print: this install has no printer, so the server refuses and the
      // operator reads why (same message as before the migration).
      expectRefusal(page, "SaleService/PrintReceipt");
      await receipt.getByRole("button", { name: "Print", exact: true }).click();
      await expect(page.getByText(/printing is not configured/)).toBeVisible();

      // What the server stored is what the screen showed.
      type Sale = { id: string; items?: Array<{ productId: string }> };
      const listed = await api<{ sales?: Sale[] }>(page, "pos_iface.v1.SaleService/ListSales", { query: p.name, limit: 5 });
      const saleId = (listed.sales ?? []).find((s) => (s.items ?? []).some((i) => i.productId === p.id))?.id;
      expect(saleId).toBeTruthy();
      const sale = (await api<{ sale: Json }>(page, "pos_iface.v1.SaleService/GetSale", { id: saleId })).sale;
      expect(sale).toMatchObject({
        status: "SALE_STATUS_COMPLETED",
        subtotal: "30000",
        cartDiscount: "3000",
        cartDiscountType: "PERCENT",
        cartDiscountValue: "1000", // basis points
        biayaJasa: "1500",
        total: "28500",
        paidAmount: "30000",
        paymentSource: "PAYMENT_SOURCE_CASH",
      });
      await receipt.getByRole("button", { name: "New sale" }).click();
      await expect(receipt).toBeHidden();

      // Order page, then a full refund that puts the unit back.
      await page.goto(`/orders/${saleId}`);
      await expect(page.getByText("Completed", { exact: true })).toBeVisible();
      await expect(page.getByText(p.name).first()).toBeVisible();
      await expect(page.locator("main")).toContainText(money(28500));
      await page.getByRole("button", { name: "Refund", exact: true }).click();
      const confirm = page.getByRole("alertdialog");
      await confirm.getByRole("button", { name: "Refund order" }).click();
      await expect(page.getByText("Order refunded")).toBeVisible();
      await expect(page.getByText("Refunded", { exact: true })).toBeVisible();
      const back = await api<{ product: { readyStock?: string } }>(page, "inventory_iface.v1.ProductService/GetProduct", { id: p.id });
      expect(Number(back.product.readyStock ?? 0)).toBe(10);
    } finally {
      await putSettings(page, settings, {});
    }
  });

  test("3. products: server paging and the archived tab; an edit's price shows in the detail tabs with the batch, restock, movements and discount", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    // 27 products sharing a search marker: 25 + 2 across two pages.
    const created: string[] = [];
    for (let i = 0; i < 27; i++) {
      const r = await api<{ product: { id: string } }>(page, "inventory_iface.v1.ProductService/CreateProduct", {
        sku: `PB2PG-${m}-${String(i).padStart(2, "0")}`,
        name: `PB2 Paged ${m} ${String(i).padStart(2, "0")}`,
        unit: "pcs",
        unitPrice: String(1000 + i),
      });
      created.push(r.product.id);
    }
    await api(page, "inventory_iface.v1.ProductService/ArchiveProduct", { id: created[26] });

    await page.goto("/products");
    await page.getByPlaceholder(/Search name or SKU|Cari/i).fill(`PB2PG-${m}`);
    await expect(page.getByText("Showing 1–25 of 26", { exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: `PB2PG-${m}-00` })).toBeVisible();
    await page.getByRole("button", { name: /^Next/ }).click();
    await expect(page.getByText("Showing 26–26 of 26", { exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: `PB2PG-${m}-25` })).toBeVisible();
    await page.getByRole("tab", { name: /^Archived/ }).click();
    await expect(page.getByText("Showing 1–1 of 1", { exact: true })).toBeVisible();
    await expect(page.getByRole("cell", { name: `PB2PG-${m}-26` })).toBeVisible();

    // A product with a history: received from a supplier in boxes, one sale,
    // one discount rule; then its base price is edited in the UI.
    const p = await seedProduct(page, m, { prefix: "PB2DT", price: 1000 });
    const sup = await seedSupplier(page, m, "PB2DT");
    const box = p.units.find((u) => u.name === "box")!;
    const po = await api<{ order: { id: string; items: Array<{ id: string }> } }>(
      page,
      "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder",
      {
        supplierId: sup.id,
        items: [{ productId: p.id, orderedQty: 2, packCostPrice: "50000", productUnitId: box.id }],
      },
    );
    await api(page, "purchasing_iface.v1.PurchaseOrderService/SendPurchaseOrder", { id: po.order.id });
    await api(page, "purchasing_iface.v1.PurchaseReceiptService/CreateReceipt", {
      purchaseOrderId: po.order.id,
      lines: [{ purchaseOrderItemId: po.order.items[0].id, qty: 2, batchNumber: `PB2DT-L-${m}`, expiryDate: "2099-12-31" }],
    });
    const s = (await api<{ sale: { id: string } }>(page, "pos_iface.v1.SaleService/StartSale", {})).sale;
    await api(page, "pos_iface.v1.SaleService/AddItem", { saleId: s.id, productId: p.id, qty: 3 });
    await api(page, "pos_iface.v1.SaleService/CompleteSale", { saleId: s.id, paymentSource: "PAYMENT_SOURCE_CASH", paidAmount: "3000" });
    await api(page, "inventory_iface.v1.ProductDiscountService/CreateProductDiscount", {
      productId: p.id,
      discountType: "PERCENT",
      perItem: true,
      value: "500", // 5 %
      minQty: 4,
    });

    await page.goto(`/products/${p.id}`);
    await expect(page.getByRole("heading", { name: p.name })).toBeVisible();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: /Base price/i }).fill("1200");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator("main")).toContainText(money(1200));

    // Batches: the received lot, 200 − 3 = 197 tablets.
    await expect(page.getByRole("tab", { name: "Batches" })).toBeVisible();
    await expect(page.getByRole("cell", { name: `PB2DT-L-${m}` })).toBeVisible();
    // Price history: old and new base price.
    await page.getByRole("tab", { name: /price history/i }).first().click();
    const prices = page.getByRole("tabpanel");
    await expect(prices).toContainText(money(1200));
    await expect(prices).toContainText(money(1000));
    // Restock log: the supplier and the box.
    await page.getByRole("tab", { name: /restock/i }).click();
    await expect(page.getByRole("tabpanel")).toContainText(sup.name);
    // Movements: the purchase and the sale.
    await page.getByRole("tab", { name: /movement/i }).click();
    await expect(page.getByRole("tabpanel")).toContainText(/Purchase/i);
    await expect(page.getByRole("tabpanel")).toContainText(/Sale/i);
    // Discounts: the 5 % rule from 4.
    await page.getByRole("tab", { name: /discount/i }).click();
    await expect(page.getByRole("tabpanel")).toContainText("5%");
  });

  test("4a. a new restock draft (ProductUnit in localStorage) survives a reload and creates the same order", async ({ page }) => {
    const m = marker();
    await page.goto("/");
    const p = await seedProduct(page, m, { prefix: "PB2RD" });
    const sup = await seedSupplier(page, m, "PB2RD");
    const user = await me(page);
    await page.evaluate((k: string) => localStorage.removeItem(k), DRAFT_KEY(user.id));

    await page.goto("/purchasing/new");
    await startRestock(page, sup.name, p.name);
    await setFirstLineUnit(page, "box");
    await firstLineCells(page).nth(2).getByRole("textbox").fill("5");
    await firstLineCells(page).nth(3).getByRole("textbox").fill("300000");
    await expect
      .poll(async () => (await page.evaluate((k: string) => localStorage.getItem(k), DRAFT_KEY(user.id))) ?? "")
      .toContain("300000");
    const kept = JSON.parse((await page.evaluate((k: string) => localStorage.getItem(k), DRAFT_KEY(user.id)))!);
    // The units went through toJson: proto JSON (int64 as a string), no $typeName.
    expect(kept.seed.lines[0].units.map((u: Json) => [u.name, u.factor ?? "0"])).toEqual(
      expect.arrayContaining([["tablet", "1"], ["strip", "10"], ["box", "100"]]),
    );
    expect(JSON.stringify(kept)).not.toContain("$typeName");

    await page.reload();
    await expect(page.getByText("Continue your unfinished restock order?")).toBeVisible();
    await expect(page.getByText(new RegExp(`${sup.name} · 1 (product|medicine)`))).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByText("Continue your unfinished restock order?")).toBeHidden();
    await expect(page.getByRole("table").locator('button[role="combobox"]').first()).toContainText("box");
    await expect(firstLineCells(page).nth(2).getByRole("textbox")).toHaveValue("5");
    await expect(firstLineCells(page).nth(3).getByRole("textbox")).toHaveValue(/300[.,]000/);
    await expect(firstLineCells(page).nth(6)).toContainText(money(1500000));

    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForURL(/\/purchasing\/[0-9a-f-]{36}$/);
    await expect(page.getByText(sup.name).first()).toBeVisible();
    await expect(page.getByText("5 box").first()).toBeVisible();
    // A successful Create clears the kept draft.
    expect(await page.evaluate((k: string) => localStorage.getItem(k), DRAFT_KEY(user.id))).toBeNull();
  });

  test("4b. a restock draft kept by the previous (protobuf-es v1) build still loads and creates the order", async ({ page }) => {
    // protobuf-v2.old-restock-draft.json is the localStorage value the v1
    // build wrote (captured from refs/e2e/specs/t_3cd04c87's binary), with its
    // ids and names replaced by placeholders filled from this run's seed.
    const here = path.dirname(fileURLToPath(import.meta.url));
    const tmpl = fs.readFileSync(path.join(here, "protobuf-v2.old-restock-draft.json"), "utf8");
    const m = marker();
    await page.goto("/");
    const p = await seedProduct(page, m, { prefix: "PB2OD" });
    const sup = await seedSupplier(page, m, "PB2OD");
    const user = await me(page);
    const unit = (n: string) => p.units.find((u) => u.name === n)!.id;
    const raw = tmpl
      .replaceAll("__SUPPLIER_ID__", sup.id)
      .replaceAll("__PRODUCT_ID__", p.id)
      .replaceAll("__UNIT_TABLET__", unit("tablet"))
      .replaceAll("__UNIT_STRIP__", unit("strip"))
      .replaceAll("__UNIT_BOX__", unit("box"))
      .replaceAll("__PRODUCT_NAME__", p.name)
      .replaceAll("__PRODUCT_SKU__", p.sku)
      .replaceAll('"__SAVED_AT__"', String(Date.now() - 60_000))
      .trim();
    JSON.parse(raw); // still valid JSON after the substitution
    await page.evaluate(([k, v]: readonly [string, string]) => localStorage.setItem(k, v), [DRAFT_KEY(user.id), raw] as const);

    await page.goto("/purchasing/new");
    await expect(page.getByText("Continue your unfinished restock order?")).toBeVisible();
    await expect(page.getByText(new RegExp(`${sup.name} · 1 (product|medicine)`))).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByText(p.name).first()).toBeVisible();
    await expect(page.getByRole("table").locator('button[role="combobox"]').first()).toContainText("box");
    await expect(firstLineCells(page).nth(2).getByRole("textbox")).toHaveValue("5");
    await expect(firstLineCells(page).nth(3).getByRole("textbox")).toHaveValue(/300[.,]000/);
    await expect(firstLineCells(page).nth(6)).toContainText(money(1500000));
    // The units came back as real ProductUnits: switching to strip re-derives.
    await setFirstLineUnit(page, "strip");
    await setFirstLineUnit(page, "box");

    await page.getByRole("button", { name: "Create" }).click();
    await page.waitForURL(/\/purchasing\/[0-9a-f-]{36}$/);
    const poId = page.url().split("/").pop()!;
    await expect(page.getByText("5 box").first()).toBeVisible();
    const po = (await api<{ order: Json }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id: poId })).order;
    expect(po.supplierId).toBe(sup.id);
    expect(po.items).toHaveLength(1);
    expect(po.items[0]).toMatchObject({ productId: p.id, orderedQty: 500, productUnitId: unit("box"), unitName: "box" });
  });

  test("4c. a broken or older-version restock draft is dropped without a crash", async ({ page }) => {
    await page.goto("/");
    const user = await me(page);
    for (const bad of [
      "{not json",
      JSON.stringify({ v: 0, savedAt: Date.now(), seed: { lines: [] } }),
      JSON.stringify({ v: 1, savedAt: Date.now(), seed: { supplierId: "x", lines: [{ units: [{ factor: { no: 1 } }] }] } }),
    ]) {
      await page.evaluate(([k, v]: readonly [string, string]) => localStorage.setItem(k, v), [DRAFT_KEY(user.id), bad] as const);
      await page.goto("/purchasing/new");
      await expect(page.getByPlaceholder("Select supplier")).toBeVisible();
      await expect(page.getByText("Continue your unfinished restock order?")).toBeHidden();
      expect(await page.evaluate((k: string) => localStorage.getItem(k), DRAFT_KEY(user.id))).toBeNull();
    }
  });

  test("4d. purchasing: receive part then the rest, return goods, pay — status and amounts as before", async ({ page }) => {
    const m = marker();
    await page.goto("/");
    const p = await seedProduct(page, m, { prefix: "PB2RC" });
    const sup = await seedSupplier(page, m, "PB2RC");
    const box = p.units.find((u) => u.name === "box")!;
    const po = await api<{ order: { id: string } }>(page, "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder", {
      supplierId: sup.id,
      items: [{ productId: p.id, orderedQty: 5, packCostPrice: "100000", productUnitId: box.id }],
    });
    await page.goto(`/purchasing/${po.order.id}`);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByText("Sent", { exact: true })).toBeVisible();

    const receive = async (qty: string, lot: string) => {
      await page.getByRole("button", { name: "Receive", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const cells = dialog.getByRole("table").getByRole("row").nth(1).getByRole("cell");
      await cells.nth(1).getByRole("textbox").fill(qty);
      await cells.nth(2).getByRole("textbox").fill(lot);
      const expiry = cells.nth(3).getByRole("textbox");
      await expiry.fill("31/12/2099");
      await expiry.blur();
      await dialog.getByRole("button", { name: "Receive", exact: true }).click();
      await expect(dialog).toBeHidden();
    };
    await receive("2", `PB2RC-A-${m}`);
    await expect(page.getByText("Partially Received", { exact: true }).first()).toBeVisible();
    let order = (await api<{ order: Json }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id: po.order.id })).order;
    expect(order.items[0].receivedQty).toBe(200);
    await receive("3", `PB2RC-B-${m}`);
    await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();
    order = (await api<{ order: Json }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id: po.order.id })).order;
    expect(order.items[0].receivedQty).toBe(500);
    expect(order.orderedTotal).toBe("500000");

    // Return 1 box of the first lot.
    await page.getByRole("button", { name: "Return", exact: true }).click();
    const ret = page.getByRole("dialog");
    await expect(ret.getByText("Return to supplier")).toBeVisible();
    await ret.getByPlaceholder(/damaged, expired/).fill("rusak");
    const lotRow = ret.getByRole("row").filter({ hasText: `PB2RC-A-${m}` });
    await expect(lotRow).toContainText("2 box");
    await lotRow.getByRole("textbox").fill("1");
    await ret.getByRole("button", { name: "Return", exact: true }).click();
    await expect(ret).toBeHidden();
    await expect(page.getByText("Return to supplier ✓")).toBeVisible();
    const returns = await api<{ returns?: Json[] }>(page, "purchasing_iface.v1.PurchaseReturnService/ListPurchaseReturns", {
      purchaseOrderId: po.order.id,
    });
    expect(returns.returns ?? []).toHaveLength(1);
    expect(Number((await batchQtyByLot(page, p.id, `PB2RC-A-${m}`)) ?? -1)).toBe(100);

    // Pay what is still owed (500,000 − what the return took off).
    order = (await api<{ order: Json }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id: po.order.id })).order;
    const owed = Number(order.outstanding ?? 0);
    expect(Number(order.returnedAmount ?? 0)).toBe(100000);
    expect(owed, "the returned box no longer counts as owed").toBe(400000);
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    const pay = page.getByRole("dialog");
    await expect(pay.getByText("Record payment")).toBeVisible();
    await expect(pay.locator("label").filter({ hasText: /^Amount\s*\*?$/ }).locator("..").getByRole("textbox")).toHaveValue(
      /^400[.,]000$/,
    );
    await pay.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(pay).toBeHidden();
    await expect
      .poll(async () => {
        const o = (await api<{ order: Json }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id: po.order.id })).order;
        return [o.paidAmount, o.outstanding ?? "0"];
      })
      .toEqual(["400000", "0"]);
    // The page shows the order's own status, whatever the server made it.
    const status = (await api<{ order: Json }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id: po.order.id })).order.status as string;
    const label = { PO_STATUS_PARTIALLY_RECEIVED: "Partially Received", PO_STATUS_RECEIVED: "Received", PO_STATUS_CLOSED: "Closed" }[status];
    expect(label, status).toBeTruthy();
    await page.reload();
    await expect(page.getByText(label!, { exact: true }).first()).toBeVisible();
  });

  test("6a. settings: the app title saves, re-brands the tab and sidebar, and is kept in the branding cache across a reload", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const settings = await getSettings(page);
    const title = `PB2 Toko ${m}`;
    try {
      await page.goto("/settings/general");
      const field = page.getByRole("textbox", { name: "App title" });
      await expect(field).toBeVisible();
      await field.fill(title);
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByText("Save ✓")).toBeVisible();
      await expect(page).toHaveTitle(title);
      await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
      const cache = await page.evaluate(() => localStorage.getItem("justmart_branding"));
      expect(JSON.parse(cache!)).toEqual({ businessType: 2, appTitle: title });
      expect(cache).not.toContain("$typeName");

      // A cold load paints the cached brand, then confirms it.
      await page.reload();
      await expect(page).toHaveTitle(title);
      expect((await getSettings(page)).appTitle).toBe(title);
    } finally {
      await putSettings(page, settings, {});
    }
  });

  test("6b. warehouses: switching in the TopBar sends X-Warehouse-Id; a transfer and a stocktake count work through the UI", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const main = (await api<{ memberships?: Array<{ warehouseId: string; isDefault?: boolean }> }>(
      page,
      "warehouse_iface.v1.WarehouseService/ListUserWarehouses",
      { limit: 1000 },
    )).memberships!.find((w) => w.isDefault)!.warehouseId;
    const w = await seedWarehouse(page, m);
    const p = await seedProduct(page, m, { prefix: "PB2WH", qty: 50 }); // in MAIN

    // Switch the active warehouse in the TopBar: the next calls carry its id.
    await page.goto("/products");
    await page.getByRole("button", { name: /Select warehouse|·/i }).first().click();
    const picker = page.getByRole("dialog");
    await picker.getByRole("textbox").fill(w.code.toLowerCase());
    const carries = page.waitForRequest((r) => r.url().includes("/api/") && r.headers()["x-warehouse-id"] === w.id);
    await picker.getByText(`${w.code} · ${w.name}`).click();
    await carries;
    await expect(page.getByText(`${w.code} · ${w.name}`)).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("justmart_warehouse_id"))).toBe(w.id);
    // Back to MAIN for the transfer (source = the active warehouse).
    await page.evaluate((id: string) => localStorage.setItem("justmart_warehouse_id", id), main);

    // Transfer 3 strips (30 tablets) MAIN → the new warehouse.
    await page.goto("/inventory/transfers");
    await page.getByRole("button", { name: "New Transfer" }).click();
    const drawer = page.getByRole("dialog", { name: "New Transfer" });
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: /Select warehouse/ }).click();
    const toPicker = page.getByRole("dialog", { name: "Select warehouse" });
    await toPicker.getByPlaceholder("Search").fill(w.code);
    await toPicker.getByText(`${w.code} · ${w.name}`).click();
    await expect(toPicker).toBeHidden();
    await drawer.getByRole("button", { name: /Add batch/ }).click();
    const batchPicker = page.getByRole("dialog", { name: "Add batch" });
    await batchPicker.getByPlaceholder("Search").fill(p.batchNumber!);
    await batchPicker.getByText(p.name).first().click();
    await expect(batchPicker).toBeHidden();
    const line = drawer.getByRole("row").filter({ hasText: p.name });
    await expect(line).toContainText("50 tablet");
    await line.getByRole("combobox").click();
    await page.locator('[role="option"]').filter({ visible: true }).filter({ hasText: /^strip$/ }).click();
    await line.getByRole("textbox").fill("3");
    await expect(line).toContainText("= 30 tablet");
    await drawer.getByRole("textbox").last().fill(`PB2 transfer ${m}`);
    await drawer.getByRole("button", { name: "Transfer", exact: true }).click();
    await expect(page.getByText("Transfer recorded")).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: `PB2 transfer ${m}` })).toBeVisible();
    expect(await batchQty(page, p.batchId!, main)).toBe(20);
    expect(await batchQty(page, p.batchId!, w.id)).toBe(30);

    // Stocktake in the new warehouse: seed its stock, count 28 of 30, complete.
    await page.evaluate((id: string) => localStorage.setItem("justmart_warehouse_id", id), w.id);
    await page.goto("/inventory/stocktake");
    await page.getByRole("button", { name: /New session/i }).click();
    await page.waitForURL(/\/inventory\/stocktake\/[0-9a-f-]+$/);
    await page.getByRole("button", { name: "Seed all in-stock" }).click();
    const st = page.getByRole("row").filter({ hasText: p.batchNumber! });
    await expect(st).toContainText("30");
    const counted = st.getByRole("spinbutton");
    await counted.fill("28");
    await counted.press("Enter");
    await expect(st).toContainText("-2");
    await page.getByRole("button", { name: "Complete", exact: true }).click();
    await expect(page.getByText(/Stocktake completed — 1 adjustments written/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Complete", exact: true })).toBeHidden();
    expect(await batchQty(page, p.batchId!, w.id)).toBe(28);
    expect(await batchQty(page, p.batchId!, main)).toBe(20);
  });

  test("8a. a server validation token lands on its field, translated (users: email taken; suppliers: code taken); the corrected form saves", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/users");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const drawer = page.getByRole("dialog");
    await drawer.getByRole("textbox", { name: "Email" }).fill(OWNER.email);
    await drawer.getByRole("textbox", { name: "Name" }).fill(`PB2 Kasir ${m}`);
    await drawer.getByRole("textbox", { name: "Password" }).fill("kasir-pass-123");
    expectRefusal(page, "UserService/CreateUser");
    await drawer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(drawer.getByText("This email is already registered")).toBeVisible();
    await expect(drawer).toBeVisible();
    const email = `pb2-kasir-${m}@justmart.local`;
    await drawer.getByRole("textbox", { name: "Email" }).fill(email);
    await drawer.getByRole("button", { name: "Save", exact: true }).click();
    await expect(drawer).toBeHidden();
    const row = page.getByRole("row").filter({ hasText: email });
    // The list pages at 25 and a new user sorts LAST (owner, then by creation): on a database the rest of the suite
    // has filled it lands past page 1, so page forward until its row shows (or the pager has no next page).
    const showing = page.getByText(/^Showing \d+–\d+ of \d+$/);
    await expect(showing).toBeVisible();
    for (let i = 0; i < 40 && !(await row.isVisible()); i++) {
      const next = page.getByRole("button", { name: "Next" });
      if (!(await next.isEnabled())) break;
      const before = await showing.innerText();
      await next.click();
      await expect(showing).not.toHaveText(before);
    }
    await expect(row).toBeVisible();
    await expect(row).toContainText("Cashier");
    const users = await api<{ users?: Array<{ email: string; role: string }> }>(page, "user_iface.v1.UserService/ListUsers", {
      limit: 1000,
    });
    expect(users.users?.find((u) => u.email === email)?.role).toBe("ROLE_CASHIER");

    const sup = await seedSupplier(page, m, "PB2VE");
    await page.goto("/inventory/suppliers");
    await page.getByRole("button", { name: "Add Supplier" }).click();
    const sd = page.getByRole("dialog");
    await sd.getByRole("textbox", { name: "Code" }).fill(sup.code);
    await sd.getByRole("textbox", { name: "Name" }).fill(`PB2 Other ${m}`);
    expectRefusal(page, "SupplierService/CreateSupplier");
    await sd.getByRole("button", { name: /Save|Create/ }).click();
    await expect(sd.getByText("This supplier code is already in use")).toBeVisible();
    await sd.getByRole("textbox", { name: "Code" }).fill(`${sup.code}X`);
    await sd.getByRole("button", { name: /Save|Create/ }).click();
    await expect(sd).toBeHidden();
  });

  test("8b. a record that does not exist shows the not-found state, not a crash", async ({ page }) => {
    const missing = "00000000-0000-4000-8000-000000000999";
    for (const url of [`/products/${missing}`, `/orders/${missing}`, `/inventory/suppliers/${missing}`, `/finance/accounts/${missing}`]) {
      await page.goto(url);
      await expect(page.getByText("No results", { exact: true }).first(), url).toBeVisible();
    }
  });

  test("9. no page leaks a message internal ($typeName, [object Object], NaN) into the UI", async ({ page }) => {
    test.setTimeout(300_000);
    const m = marker();
    await page.goto("/");
    const p = await seedProduct(page, m, { prefix: "PB2SW", qty: 20 });
    const sup = await seedSupplier(page, m, "PB2SW");
    const s = (await api<{ sale: { id: string } }>(page, "pos_iface.v1.SaleService/StartSale", {})).sale;
    await api(page, "pos_iface.v1.SaleService/AddItem", { saleId: s.id, productId: p.id, qty: 2 });
    await api(page, "pos_iface.v1.SaleService/CompleteSale", { saleId: s.id, paymentSource: "PAYMENT_SOURCE_CASH", paidAmount: "2000" });
    const po = await api<{ order: { id: string } }>(page, "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder", {
      supplierId: sup.id,
      items: [{ productId: p.id, orderedQty: 10, unitCostPrice: "400" }],
    });
    const acc = await api<{ accounts?: Array<{ id: string }> }>(page, "finance_iface.v1.FinanceService/ListAccounts", { limit: 1 });
    const whs = await api<{ warehouses?: Array<{ id: string }> }>(page, "warehouse_iface.v1.WarehouseService/ListWarehouses", { limit: 1 });
    const sts = await api<{ sessions?: Array<{ id: string }> }>(page, "stocktake_iface.v1.StocktakeService/ListStocktakes", { limit: 1 });
    const mfr = await api<{ manufacturers?: Array<{ id: string }> }>(page, "inventory_iface.v1.ManufacturerService/ListManufacturers", { limit: 1 });

    const routes = [
      "/",
      "/pos",
      "/orders",
      `/orders/${s.id}`,
      "/customers",
      "/my-performance",
      "/products",
      `/products/${p.id}`,
      "/purchasing/all",
      `/purchasing/${po.order.id}`,
      `/purchasing/${po.order.id}/edit`,
      "/purchasing/new",
      "/purchasing/suppliers",
      "/inventory/suppliers",
      `/inventory/suppliers/${sup.id}`,
      "/inventory/manufacturers",
      ...(mfr.manufacturers?.[0] ? [`/inventory/manufacturers/${mfr.manufacturers[0].id}`] : []),
      "/inventory/price-agreements",
      "/inventory/batches",
      "/inventory/movements",
      "/inventory/stocktake",
      ...(sts.sessions?.[0] ? [`/inventory/stocktake/${sts.sessions[0].id}`] : []),
      "/inventory/transfers",
      "/finance/accounts",
      ...(acc.accounts?.[0] ? [`/finance/accounts/${acc.accounts[0].id}`] : []),
      "/finance/report",
      "/analytics/daily",
      "/analytics/product",
      "/analytics/user",
      "/warehouses",
      ...(whs.warehouses?.[0] ? [`/warehouses/${whs.warehouses[0].id}`] : []),
      "/users",
      "/profile",
      "/settings/general",
      "/settings/units",
      "/settings/printing",
      "/settings/tunnel",
      "/settings/backups",
    ];
    const slow: string[] = [];
    for (const url of routes) {
      await page.goto(url);
      // Some pages keep a request open (POS draft, connector stream), so
      // networkidle is best-effort; the page still gets a beat to render.
      await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => slow.push(url));
      await page.waitForTimeout(300);
      const text = await page.locator("body").innerText();
      for (const bad of ["$typeName", "[object Object]", "NaN", "Invalid Date"]) {
        expect(text.includes(bad), `${url} shows "${bad}"`).toBe(false);
      }
    }
    test.info().annotations.push({ type: "pages checked", description: String(routes.length) });
    if (slow.length) test.info().annotations.push({ type: "never network-idle", description: slow.join(", ") });
  });
});

async function batchQtyByLot(page: Page, productId: string, lot: string): Promise<number | undefined> {
  const r = await api<{ batches?: Array<{ batchNumber: string; currentQuantity?: string }> }>(
    page,
    "inventory_iface.v1.BatchService/ListBatches",
    { productId, limit: 100 },
  );
  const b = (r.batches ?? []).find((x) => x.batchNumber === lot);
  return b ? Number(b.currentQuantity ?? 0) : undefined;
}

// ---------------------------------------------------------------- capture --
// Run ONLY on the previous (protobuf-es v1) build with PBV2_CAPTURE_DRAFT_OUT
// set: writes the localStorage value that build keeps for a restock draft of 5
// box @ 300,000, plus the ids it refers to, so 4b's fixture is the real thing.
test("capture: the restock draft as the running build keeps it", async ({ page }) => {
  const out = process.env.PBV2_CAPTURE_DRAFT_OUT;
  test.skip(!out, "set PBV2_CAPTURE_DRAFT_OUT to capture");
  const m = marker();
  await page.goto("/");
  const p = await seedProduct(page, m, { prefix: "PB2CAP" });
  const sup = await seedSupplier(page, m, "PB2CAP");
  const user = await me(page);
  await page.goto("/purchasing/new");
  await startRestock(page, sup.name, p.name);
  await setFirstLineUnit(page, "box");
  await firstLineCells(page).nth(2).getByRole("textbox").fill("5");
  await firstLineCells(page).nth(3).getByRole("textbox").fill("300000");
  await expect
    .poll(async () => (await page.evaluate((k: string) => localStorage.getItem(k), DRAFT_KEY(user.id))) ?? "")
    .toContain("300000");
  const raw = await page.evaluate((k: string) => localStorage.getItem(k), DRAFT_KEY(user.id));
  fs.writeFileSync(out!, JSON.stringify({ raw, supplier: sup, product: p, userId: user.id }, null, 2));
  await page.evaluate((k: string) => localStorage.removeItem(k), DRAFT_KEY(user.id));
});
