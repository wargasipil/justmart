import fs from "node:fs";

import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test as base } from "@playwright/test";

// Keuangan UI slice: the account list + detail (statement, owner actions), the
// report, the warehouse takings card and the rewritten restock Pay dialog.
//
// One test per acceptance scenario on the card. Each test seeds what it needs
// through the Connect JSON API (setup is not what is under test) and drives the
// rule through the UI. Names carry a per-run marker so the suite can run again
// on the same database (account names are unique among active accounts).
//
// Money in the English locale renders as "IDR 40,000" / "-IDR 35,000" and a
// movement as "+IDR 60,000" / "−IDR 60,000" (U+2212); `money()` reads both.

// ------------------------------------------------------------------ fixture --

// The same rule as _helpers.ts' `test` (fail on any unexpected browser console
// error), plus one thing it cannot express: a refusal the test is driving on
// purpose. connect-go answers FailedPrecondition / InvalidArgument with HTTP
// 400 (connect v1.21 protocol_connect.go), and the browser logs every 4xx as
// "Failed to load resource" — so archiving an account that still holds money
// from the UI always logs one. _helpers' allowlist has "412 (Precondition
// Failed)" for this, which connect never sends. A test names the RPC it expects
// to be refused (expectRefusal); only that RPC's failed load is tolerated.
const CONSOLE_NOISE = [
  "Your focus-trap needs to have at least one focusable element",
  "404 (Not Found)",
  "React Router Future Flag Warning",
  "401 (Unauthorized)",
  "412 (Precondition Failed)",
  "429 (Too Many Requests)",
];

const refusals = new WeakMap<Page, string[]>();

/** The UI is about to make a call the server will refuse on purpose. */
function expectRefusal(page: Page, rpc: string): void {
  refusals.get(page)?.push(rpc);
}

function collectConsoleErrors(page: Page): string[] {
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
  return errors;
}

const test = base.extend<{ page: Page }>({
  page: async ({ page }, use, testInfo) => {
    const errors = collectConsoleErrors(page);
    await use(page);
    if (errors.length > 0 && testInfo.status === testInfo.expectedStatus) {
      throw new Error(`Unexpected console errors in ${testInfo.title}:\n  - ${errors.join("\n  - ")}`);
    }
  },
});

// ---------------------------------------------------------------- API setup --

async function api<T = unknown>(page: Page, path: string, body: unknown): Promise<T> {
  return (await page.evaluate(
    async ([p, b]: readonly [string, unknown]) => {
      const token = localStorage.getItem("justmart_access_token");
      if (!token) throw new Error("no access token");
      const res = await fetch(`/api/${p}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(b),
      });
      if (!res.ok) throw new Error(`${p}: ${res.status} ${await res.text()}`);
      return (await res.json()) as unknown;
    },
    [path, body] as const,
  )) as T;
}

/**
 * A call that is EXPECTED to be refused. Made from Node (page.request), not the
 * page, so the browser console stays clean — the suite fails a test on any
 * unexpected console error, and a refused fetch logs one.
 */
async function apiRefused(page: Page, path: string, body: unknown): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem("justmart_access_token"));
  const res = await page.request.post(`/api/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    data: body,
  });
  expect(res.ok(), `${path} should be refused`).toBe(false);
  return await res.text();
}

type Acc = { id: string; name: string };
type AccType = "CASH" | "BANK" | "EWALLET";

async function createAccount(page: Page, type: AccType, name: string, opening = 0): Promise<Acc> {
  const r = await api<{ account: { id: string } }>(page, "finance_iface.v1.FinanceService/CreateAccount", {
    type: `ACCOUNT_TYPE_${type}`,
    name,
    accountNumber: type === "CASH" ? "" : `90${Date.now() % 100000000}`,
    openingBalance: String(opening),
  });
  return { id: r.account.id, name };
}

type ApiAccount = { id: string; name: string; balance?: string; status?: string; type?: string };

async function getAccount(page: Page, id: string): Promise<ApiAccount> {
  return (await api<{ account: ApiAccount }>(page, "finance_iface.v1.FinanceService/GetAccount", { id })).account;
}

async function apiBalance(page: Page, id: string): Promise<number> {
  return Number((await getAccount(page, id)).balance ?? 0);
}

async function apiTransfer(page: Page, from: Acc, to: Acc, amount: number): Promise<void> {
  await api(page, "finance_iface.v1.FinanceService/TransferFunds", {
    fromAccountId: from.id,
    toAccountId: to.id,
    amount: String(amount),
  });
}

async function setTakings(page: Page, warehouseId: string, cash: string, nonCash: string): Promise<void> {
  await api(page, "finance_iface.v1.FinanceService/SetWarehouseAccounts", {
    warehouseId,
    cashAccountId: cash,
    nonCashAccountId: nonCash,
  });
}

async function activeWarehouseId(page: Page): Promise<string> {
  await page.goto("/");
  const id = await page.evaluate(() => localStorage.getItem("justmart_warehouse_id") ?? "");
  expect(id, "global.setup persisted an active warehouse").not.toBe("");
  return id;
}

type Entry = { kind: string; amount?: string; saleId?: string; purchaseOrderId?: string };

async function apiEntries(page: Page, accountId: string): Promise<Entry[]> {
  return (
    (
      await api<{ entries?: Entry[] }>(page, "finance_iface.v1.FinanceService/ListAccountEntries", {
        accountId,
        limit: 100,
      })
    ).entries ?? []
  );
}

type Product = { productId: string; sku: string; name: string };

async function seedProduct(page: Page, marker: string, price: number, qty: number): Promise<Product> {
  const sku = `FUI-${marker}`;
  const name = `Finance UI Med ${marker}`;
  const prod = (
    await api<{ product: { id: string } }>(page, "inventory_iface.v1.ProductService/CreateProduct", {
      sku,
      name,
      unit: "tab",
      unitPrice: String(price),
    })
  ).product;
  await api(page, "inventory_iface.v1.BatchService/CreateBatch", {
    productId: prod.id,
    batchNumber: `FUI-B-${marker}`,
    expiryDate: "2099-12-31",
    costPrice: "1000",
    initialQuantity: String(qty),
  });
  return { productId: prod.id, sku, name };
}

type Po = { poId: string; supplierId: string; productId: string };

/** A received restock order of 10 × 500 = 5,000 owed to the supplier. */
async function seedReceivedPo(page: Page, marker: string): Promise<Po> {
  const prod = await api<{ product: { id: string } }>(page, "inventory_iface.v1.ProductService/CreateProduct", {
    sku: `FUIPO-${marker}`,
    name: `Finance UI PO Med ${marker}`,
    unit: "tablet",
    unitPrice: "700",
  });
  const sup = await api<{ supplier: { id: string } }>(page, "inventory_iface.v1.SupplierService/CreateSupplier", {
    code: `FUI${marker}`,
    name: `Finance UI Supplier ${marker}`,
  });
  const po = await api<{ order: { id: string; items: Array<{ id: string }> } }>(
    page,
    "purchasing_iface.v1.PurchaseOrderService/CreatePurchaseOrder",
    {
      supplierId: sup.supplier.id,
      items: [{ productId: prod.product.id, orderedQty: 10, unitCostPrice: "500" }],
    },
  );
  await api(page, "purchasing_iface.v1.PurchaseOrderService/SendPurchaseOrder", { id: po.order.id });
  await api(page, "purchasing_iface.v1.PurchaseReceiptService/CreateReceipt", {
    purchaseOrderId: po.order.id,
    lines: [
      {
        purchaseOrderItemId: po.order.items[0].id,
        qty: 10,
        batchNumber: `FUIPO-B-${marker}`,
        expiryDate: "2099-12-31",
      },
    ],
  });
  return { poId: po.order.id, supplierId: sup.supplier.id, productId: prod.product.id };
}

async function getPo(page: Page, id: string) {
  return (
    await api<{ order: { poNo?: string; paidAmount?: string; outstanding?: string; status?: string } }>(
      page,
      "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder",
      { id },
    )
  ).order;
}

async function bestEffort(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch {
    /* cleanup only */
  }
}

// ------------------------------------------------------------------ helpers --

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "IDR 40,000" → 40000, "-IDR 35,000" / "−IDR 2,500" → negative, "—" → 0. */
function money(text: string): number {
  const t = text.trim();
  const digits = t.replace(/[^0-9]/g, "");
  if (!digits) return 0;
  return /[-−]/.test(t) ? -Number(digits) : Number(digits);
}

function dayOffset(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}

/**
 * A form field by its label: the Field.Label's parent is the Field.Root, which
 * holds the control and its error text. Labels may carry a required "*".
 */
function field(scope: Locator | Page, label: string): Locator {
  return scope
    .locator("label")
    .filter({ hasText: new RegExp(`^${escapeRe(label)}\\s*\\*?$`) })
    .first()
    .locator("xpath=..");
}

/** Pick an account in an AccountSelect (async search) by typing its name. */
async function pickAccount(page: Page, combo: Locator, name: string): Promise<void> {
  await combo.click();
  await combo.fill(name);
  const opt = option(page, name);
  await expect(opt).toBeVisible();
  await opt.click();
}

/**
 * A listbox option by its visible text (string = contains, RegExp = matches).
 * Not getByRole("option"): inside a dialog or drawer the picker's portal sits
 * under aria-hidden (Ark's modal hides everything outside the dialog, and the
 * portal is outside it) — pre-existing and app-wide, the Users "Create User"
 * drawer's role picker is the same — so role queries see no options there.
 */
function option(page: Page, text: string | RegExp): Locator {
  return page.locator('[role="option"]').filter({ visible: true }).filter({ hasText: text });
}

/** Pick an entry of an <EnumSelect> (Chakra Select) by its exact label. */
async function pickEnum(page: Page, trigger: Locator, label: string): Promise<void> {
  await trigger.click();
  await option(page, new RegExp(`^${escapeRe(label)}$`)).click();
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** What the date picker shows for `d`, in the format its placeholder announces. */
async function dateText(input: Locator, d: Date): Promise<string> {
  const ph = (await input.getAttribute("placeholder")) ?? "mm/dd/yyyy";
  const dd = pad2(d.getDate());
  const mm = pad2(d.getMonth() + 1);
  return ph.toLowerCase().startsWith("dd") ? `${dd}/${mm}/${d.getFullYear()}` : `${mm}/${dd}/${d.getFullYear()}`;
}

/** Type a day into a FormField type="date" (Chakra DatePicker: type, then blur). */
async function fillDate(f: Locator, d: Date): Promise<void> {
  const input = f.locator("input").first();
  await input.fill(await dateText(input, d));
  await input.blur();
}

async function expectDate(f: Locator, d: Date): Promise<void> {
  const input = f.locator("input").first();
  await expect(input).toHaveValue(await dateText(input, d));
}

/** The value cell of a summary tile (Chakra Stat: dt label + dd value). */
function tile(page: Page, label: string): Locator {
  return page
    .locator("dt")
    .filter({ hasText: new RegExp(`^${escapeRe(label)}$`) })
    .first()
    .locator("xpath=following-sibling::*[1]");
}

/** True when the element is painted in the theme's error colour (fg.error). */
async function isErrorColored(loc: Locator): Promise<boolean> {
  return await loc.evaluate((el) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--chakra-colors-fg-error)";
    document.body.appendChild(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return want !== "" && getComputedStyle(el).color === want;
  });
}

async function openAccount(page: Page, acc: Acc): Promise<void> {
  await page.goto(`/finance/accounts/${acc.id}`);
  await expect(page.getByRole("heading", { name: acc.name, exact: true })).toBeVisible();
}

/** The Balance figure in the detail page's info block. */
function detailBalance(page: Page): Locator {
  return page
    .getByText("Balance", { exact: true })
    .first()
    .locator("xpath=following-sibling::*[1]")
    .locator("span")
    .first();
}

async function expectDetailBalance(page: Page, n: number): Promise<void> {
  await expect.poll(async () => money(await detailBalance(page).innerText())).toBe(n);
}

type StatementRow = { date: string; kind: string; desc: string; amount: number; after: number; links: string[] };

/** The statement table (desktop) as rows, newest first. */
async function readStatement(page: Page): Promise<StatementRow[]> {
  const table = page.locator("table").last();
  await expect(table).toBeVisible();
  const raw = await table.locator("tbody tr").evaluateAll((trs) =>
    trs.map((tr) => ({
      cells: Array.from(tr.querySelectorAll("td")).map((td) => (td as HTMLElement).innerText.trim()),
      links: Array.from(tr.querySelectorAll("a")).map((a) => a.getAttribute("href") ?? ""),
    })),
  );
  return raw
    .filter((r) => r.cells.length === 5)
    .map((r) => ({
      date: r.cells[0],
      kind: r.cells[1],
      desc: r.cells[2],
      amount: money(r.cells[3]),
      after: money(r.cells[4]),
      links: r.links,
    }));
}

/** Poll the statement (reloading the page) until `pred` holds for some row. */
async function waitForStatementRow(
  page: Page,
  acc: Acc,
  pred: (r: StatementRow) => boolean,
): Promise<StatementRow> {
  let found: StatementRow | undefined;
  await expect
    .poll(
      async () => {
        await openAccount(page, acc);
        found = (await readStatement(page)).find(pred);
        return !!found;
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  return found!;
}

function dialogNamed(page: Page, title: string | RegExp): Locator {
  return page.getByRole("dialog").filter({ hasText: title });
}

/** The fixture only watches the default page; this watches another one. */
function watchConsole(p: Page): string[] {
  return collectConsoleErrors(p);
}

async function loginFresh(browser: Browser, baseURL: string, email: string, password: string) {
  // browser.newContext() inside Playwright Test inherits the project's `use`
  // (the owner's storageState): start from an empty one to really sign in.
  const ctx = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const p = await ctx.newPage();
  const errors = watchConsole(p);
  await p.goto("/login");
  await p.getByRole("textbox", { name: "Email" }).fill(email);
  await p.getByRole("textbox", { name: "Password" }).fill(password);
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.waitForURL((url) => !url.pathname.endsWith("/login"));
  return { ctx, p, errors };
}

async function createUser(page: Page, email: string, role: number): Promise<string> {
  const u = await api<{ user: { id: string } }>(page, "user_iface.v1.UserService/CreateUser", {
    email,
    name: `Finance ${email.split("@")[0]}`,
    password: "Test1234!",
    role,
  });
  return u.user.id;
}

/** Sell one unit at the POS (UI). Cash is paid exactly. Returns the sale id. */
async function sellOneAtPos(page: Page, p: Product, price: number, nonCash = false): Promise<string> {
  await page.goto("/pos");
  await page.waitForLoadState("networkidle");
  await page.getByPlaceholder(/search (medicine|product)|cari/i).fill(p.sku);
  await page.waitForTimeout(400);
  await page.getByText(p.name).first().click();
  // The cart holds the line (an add clears the search box, so "search row +
  // cart row" only held while the catalog was small enough to list it).
  await expect(page.getByText(/^1 items?$/)).toBeVisible();
  if (nonCash) {
    await page.getByRole("radio", { name: "Non-cash" }).check({ force: true });
  } else {
    await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill(String(price));
  }
  await page.keyboard.press("F8");
  const receipt = page.getByRole("dialog");
  await expect(receipt).toBeVisible({ timeout: 5000 });
  await expect(receipt.getByText(p.name)).toBeVisible();

  type Sale = { id: string; items?: Array<{ productId: string }> };
  const sales = await api<{ sales?: Sale[] }>(page, "pos_iface.v1.SaleService/ListSales", { query: p.name, limit: 10 });
  const mine = (sales.sales ?? []).filter((s) => (s.items ?? []).some((it) => it.productId === p.productId));
  expect(mine.length, "the completed sale is listed").toBeGreaterThan(0);
  return mine[0].id;
}

async function refundFromOrderPage(page: Page, saleId: string): Promise<void> {
  await page.goto(`/orders/${saleId}`);
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Refund", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Refund order" }).click();
  await expect(page.getByText("Order refunded")).toBeVisible();
}

const OWNER_ACTIONS = ["Transfer", "Capital in", "Capital out", "Reconcile", "Edit", "Archive"];

// ------------------------------------------------------------------- tests --

test.describe("Keuangan UI", () => {
  test("scenario 1: roles — owner gets every action, Admin reads only, the till sees no Keuangan", async ({
    page,
    browser,
    baseURL,
  }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    const a = await createAccount(page, "CASH", `Roles Kas ${m}`, 30000);
    const b = await createAccount(page, "BANK", `Roles Bank ${m}`, 0);
    await apiTransfer(page, a, b, 10000);

    // --- OWNER ---
    await page.goto("/");
    await page.getByRole("button", { name: "Finance", exact: true }).click();
    await expect(page.getByRole("link", { name: "Accounts", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Report", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Accounts", exact: true }).click();
    await expect(page).toHaveURL(/\/finance\/accounts$/);
    await expect(page.getByRole("button", { name: "New account" })).toBeVisible();
    await openAccount(page, a);
    for (const name of OWNER_ACTIONS) {
      await expect(page.getByRole("button", { name, exact: true }), `owner sees ${name}`).toBeVisible();
    }

    // --- Admin (PHARMACIST) + CASHIER + APOTEKER ---
    const settings = (
      await api<{ settings: { lowStockThreshold?: number; appTitle?: string; refundWindowDays?: number; businessType?: string } }>(
        page,
        "settings_iface.v1.SettingsService/GetSettings",
        {},
      )
    ).settings;
    const restoreMode = settings.businessType === "BUSSINESS_TYPE_PHARMACY_SHOP" ? settings.businessType : "BUSSINESS_TYPE_RETAIL";
    const adminEmail = `fin-admin-${m}@justmart.local`;
    const cashierEmail = `fin-cashier-${m}@justmart.local`;
    const apotekerEmail = `fin-apoteker-${m}@justmart.local`;
    const userIds: string[] = [];
    userIds.push(await createUser(page, adminEmail, 2));
    userIds.push(await createUser(page, cashierEmail, 3));
    // APOTEKER can only be assigned in pharmacy mode; switch, create, switch back.
    const update = (businessType: string) =>
      api(page, "settings_iface.v1.SettingsService/UpdateSettings", {
        lowStockThreshold: settings.lowStockThreshold ?? 10,
        appTitle: settings.appTitle ?? "",
        refundWindowDays: settings.refundWindowDays ?? 7,
        businessType,
      });
    try {
      await update("BUSSINESS_TYPE_PHARMACY_SHOP");
      userIds.push(await createUser(page, apotekerEmail, 4));
    } finally {
      await update(restoreMode);
    }

    try {
      // Admin: Keuangan menu, list, detail, statement, report — no write buttons.
      const admin = await loginFresh(browser, baseURL!, adminEmail, "Test1234!");
      try {
        const p = admin.p;
        await p.getByRole("button", { name: "Finance", exact: true }).click();
        await expect(p.getByRole("link", { name: "Accounts", exact: true })).toBeVisible();
        await expect(p.getByRole("link", { name: "Report", exact: true })).toBeVisible();
        await p.getByRole("link", { name: "Accounts", exact: true }).click();
        await expect(p.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();
        await p.getByRole("textbox", { name: /Search name, bank or number/ }).fill(m);
        await expect(p.getByRole("row", { name: new RegExp(escapeRe(a.name)) })).toBeVisible();
        await expect(p.getByRole("button", { name: "New account" })).toHaveCount(0);

        await p.getByRole("row", { name: new RegExp(escapeRe(a.name)) }).click();
        await expect(p).toHaveURL(new RegExp(`/finance/accounts/${a.id}$`));
        await expect(p.getByRole("heading", { name: a.name, exact: true })).toBeVisible();
        await expect(p.getByRole("heading", { name: "Statement" })).toBeVisible();
        await expect(p.locator("table").last().getByText(`Transfer to ${b.name}`)).toBeVisible();
        for (const name of [...OWNER_ACTIONS, "Restore"]) {
          await expect(p.getByRole("button", { name, exact: true }), `Admin must not see ${name}`).toHaveCount(0);
        }

        await p.goto("/finance/report");
        await expect(p.getByRole("heading", { name: "Finance report" })).toBeVisible();
        await expect(p.locator("table").first().locator("tfoot tr")).toBeVisible();
        expect(admin.errors, "Admin console errors").toEqual([]);
      } finally {
        await admin.ctx.close();
      }

      // CASHIER and APOTEKER: no Keuangan menu, the URL does not show the page.
      for (const email of [cashierEmail, apotekerEmail]) {
        const till = await loginFresh(browser, baseURL!, email, "Test1234!");
        try {
          const p = till.p;
          await expect(p.getByRole("link", { name: /dashboard/i }).first()).toBeVisible();
          await expect(p.getByRole("button", { name: "Finance", exact: true }), `${email}: no Finance menu`).toHaveCount(0);
          await expect(p.getByRole("link", { name: "Accounts", exact: true })).toHaveCount(0);
          for (const url of ["/finance/accounts", `/finance/accounts/${a.id}`, "/finance/report"]) {
            await p.goto(url);
            await expect(p.getByText(/Access denied/)).toBeVisible();
            await expect(p.getByRole("heading", { name: "Accounts", exact: true })).toHaveCount(0);
            await expect(p.getByText(a.name)).toHaveCount(0);
            await expect(p.getByRole("heading", { name: "Finance report" })).toHaveCount(0);
          }
          expect(till.errors, `${email} console errors`).toEqual([]);
        } finally {
          await till.ctx.close();
        }
      }
    } finally {
      for (const id of userIds) {
        await bestEffort(() => api(page, "user_iface.v1.UserService/SetUserActive", { userId: id, active: false }));
      }
    }
  });

  test("scenario 2: owner creates Kas (cash) and BCA (bank), transfers 60.000 Kas → BCA; balances, linked legs, tiles", async ({
    page,
  }) => {
    const m = String(Date.now() % 1000000);
    const kasName = `Kas ${m}`;
    const bcaName = `BCA ${m}`;

    await page.goto("/finance/accounts");
    await expect(page.getByRole("heading", { name: "Accounts", exact: true })).toBeVisible();

    // --- Kas: CASH, opening 100.000. A cash box has no account number field. ---
    await page.getByRole("button", { name: "New account" }).click();
    let drawer = dialogNamed(page, "New account");
    await expect(drawer).toBeVisible();
    await expect(field(drawer, "Type").getByRole("combobox")).toContainText("Cash");
    await expect(drawer.locator("label").filter({ hasText: /^Account number/ })).toHaveCount(0);
    await field(drawer, "Name").getByRole("textbox").fill(kasName);
    await field(drawer, "Opening balance").getByRole("textbox").fill("100000");
    await drawer.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Account created")).toBeVisible();
    await expect(drawer).toBeHidden();

    // --- BCA: BANK — the account number appears and is required. ---
    await page.getByRole("button", { name: "New account" }).click();
    drawer = dialogNamed(page, "New account");
    await expect(drawer).toBeVisible();
    // Re-opened on empty values (the drawer resets on open).
    await expect(field(drawer, "Name").getByRole("textbox")).toHaveValue("");
    await pickEnum(page, field(drawer, "Type").getByRole("combobox"), "Bank");
    await expect(field(drawer, "Account number").getByRole("textbox")).toBeVisible();
    await field(drawer, "Name").getByRole("textbox").fill(bcaName);
    await field(drawer, "Bank / provider").getByRole("textbox").fill("BCA");
    await drawer.getByRole("button", { name: "Save" }).click();
    await expect(field(drawer, "Account number").getByText("This field is required")).toBeVisible();
    await expect(drawer).toBeVisible();
    await field(drawer, "Account number").getByRole("textbox").fill(`88${m}`);
    await drawer.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Account created").first()).toBeVisible();
    await expect(drawer).toBeHidden();

    const listed = (
      await api<{ accounts?: ApiAccount[] }>(page, "finance_iface.v1.FinanceService/ListAccounts", { query: m, limit: 50 })
    ).accounts ?? [];
    const kas = listed.find((x) => x.name === kasName);
    const bca = listed.find((x) => x.name === bcaName);
    expect(kas?.type).toBe("ACCOUNT_TYPE_CASH");
    expect(bca?.type).toBe("ACCOUNT_TYPE_BANK");
    const Kas: Acc = { id: kas!.id, name: kasName };
    const Bca: Acc = { id: bca!.id, name: bcaName };

    // --- Transfer 60.000 Kas → BCA from Kas's page. ---
    await openAccount(page, Kas);
    await expectDetailBalance(page, 100000);
    await page.getByRole("button", { name: "Transfer", exact: true }).click();
    const dlg = dialogNamed(page, "Transfer funds");
    await expect(dlg).toBeVisible();
    await pickAccount(page, field(dlg, "To").getByRole("combobox"), bcaName);
    await field(dlg, "Amount").getByRole("textbox").fill("60000");
    await dlg.getByRole("button", { name: "Transfer", exact: true }).click();
    await expect(page.getByText("Transfer recorded")).toBeVisible();
    await expect(dlg).toBeHidden();

    await expectDetailBalance(page, 40000);
    const out = (await readStatement(page)).find((r) => r.kind === "Transfer");
    expect(out, "Kas statement has the outgoing leg").toBeDefined();
    expect(out!.desc).toContain(`Transfer to ${bcaName}`);
    expect(out!.amount).toBe(-60000);
    expect(out!.after).toBe(40000);
    expect(out!.links).toContain(`/finance/accounts/${Bca.id}`);

    // The leg links to the other account, which carries the incoming leg.
    await page.locator("table").last().getByRole("link", { name: bcaName }).click();
    await expect(page).toHaveURL(new RegExp(`/finance/accounts/${Bca.id}$`));
    await expect(page.getByRole("heading", { name: bcaName, exact: true })).toBeVisible();
    await expectDetailBalance(page, 60000);
    const inn = (await readStatement(page)).find((r) => r.kind === "Transfer");
    expect(inn, "BCA statement has the incoming leg").toBeDefined();
    expect(inn!.desc).toContain(`Transfer from ${kasName}`);
    expect(inn!.amount).toBe(60000);
    expect(inn!.after).toBe(60000);
    expect(inn!.links).toContain(`/finance/accounts/${Kas.id}`);

    // --- The summary tiles describe the same filtered set as the list. ---
    await page.goto("/finance/accounts");
    await page.getByRole("textbox", { name: /Search name, bank or number/ }).fill(m);
    await expect(page.getByRole("row", { name: new RegExp(escapeRe(kasName)) })).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(escapeRe(bcaName)) })).toBeVisible();
    await expect(page.locator("table tbody tr")).toHaveCount(2);
    const rowBalance = async (name: string) =>
      money(await page.getByRole("row", { name: new RegExp(escapeRe(name)) }).getByRole("cell").nth(4).innerText());
    expect(await rowBalance(kasName)).toBe(40000);
    expect(await rowBalance(bcaName)).toBe(60000);
    await expect.poll(async () => money(await tile(page, "Total balance").innerText())).toBe(100000);
    expect(money(await tile(page, "Cash").innerText())).toBe(40000);
    expect(money(await tile(page, "Bank").innerText())).toBe(60000);
    expect(money(await tile(page, "E-wallet").innerText())).toBe(0);
    expect(money(await tile(page, "Accounts").innerText())).toBe(2);
    expect(money(await tile(page, "Below zero").innerText())).toBe(0);

    // Unfiltered: the Total tile is the sum of every listed balance.
    await page.getByRole("textbox", { name: /Search name, bank or number/ }).fill("");
    await expect(page.locator("table tbody tr").first()).toBeVisible();
    await expect.poll(async () => money(await tile(page, "Accounts").innerText())).toBeGreaterThan(2);
    const count = money(await tile(page, "Accounts").innerText());
    if (count <= 25) {
      await expect(page.locator("table tbody tr")).toHaveCount(count);
      const all = await page
        .locator("table tbody tr")
        .evaluateAll((trs) => trs.map((tr) => (tr.querySelectorAll("td")[4] as HTMLElement).innerText));
      const sum = all.map(money).reduce((x, y) => x + y, 0);
      expect(money(await tile(page, "Total balance").innerText())).toBe(sum);
    }
  });

  test("scenario 3: capital in/out move the balance with the right sign; overdraw goes red; reconcile needs a note to adjust", async ({
    page,
  }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    const A = await createAccount(page, "CASH", `Laci S3 ${m}`, 50000);
    const B = await createAccount(page, "BANK", `Bank S3 ${m}`, 0);

    await openAccount(page, A);
    await expectDetailBalance(page, 50000);
    expect(await isErrorColored(detailBalance(page)), "a positive balance is not red").toBe(false);

    // Capital in 25.000 → +25.000.
    await page.getByRole("button", { name: "Capital in", exact: true }).click();
    let dlg = dialogNamed(page, `Capital in · ${A.name}`);
    await expect(dlg).toBeVisible();
    await field(dlg, "Amount").getByRole("textbox").fill("25000");
    await field(dlg, "Note").getByRole("textbox").fill(`modal ${m}`);
    await dlg.getByRole("button", { name: "Capital in", exact: true }).click();
    await expect(page.getByText("Capital in recorded")).toBeVisible();
    await expect(dlg).toBeHidden();
    await expectDetailBalance(page, 75000);
    let top = (await readStatement(page))[0];
    expect(top.kind).toBe("Capital");
    expect(top.amount).toBe(25000);
    expect(top.after).toBe(75000);
    expect(top.desc).toContain(`modal ${m}`);

    // Capital out 10.000 → −10.000.
    await page.getByRole("button", { name: "Capital out", exact: true }).click();
    dlg = dialogNamed(page, `Capital out · ${A.name}`);
    await expect(dlg).toBeVisible();
    await field(dlg, "Amount").getByRole("textbox").fill("10000");
    await dlg.getByRole("button", { name: "Capital out", exact: true }).click();
    await expect(page.getByText("Capital out recorded")).toBeVisible();
    await expect(dlg).toBeHidden();
    await expectDetailBalance(page, 65000);
    top = (await readStatement(page))[0];
    expect(top.kind).toBe("Capital");
    expect(top.amount).toBe(-10000);
    expect(top.after).toBe(65000);
    expect(await apiBalance(page, A.id)).toBe(65000);

    // A transfer larger than the balance is allowed; the balance goes negative and red.
    await page.getByRole("button", { name: "Transfer", exact: true }).click();
    dlg = dialogNamed(page, "Transfer funds");
    await pickAccount(page, field(dlg, "To").getByRole("combobox"), B.name);
    await field(dlg, "Amount").getByRole("textbox").fill("100000");
    await dlg.getByRole("button", { name: "Transfer", exact: true }).click();
    await expect(page.getByText("Transfer recorded")).toBeVisible();
    await expect(dlg).toBeHidden();
    await expectDetailBalance(page, -35000);
    expect(await isErrorColored(detailBalance(page)), "a negative balance shows red").toBe(true);
    top = (await readStatement(page))[0];
    expect(top.amount).toBe(-100000);
    expect(top.after).toBe(-35000);

    // The list shows it red too and counts it below zero.
    await page.goto("/finance/accounts");
    await page.getByRole("textbox", { name: /Search name, bank or number/ }).fill(m);
    const rowA = page.getByRole("row", { name: new RegExp(escapeRe(A.name)) });
    await expect(rowA).toBeVisible();
    const balA = rowA.getByRole("cell").nth(4).locator("span").first();
    expect(money(await balA.innerText())).toBe(-35000);
    expect(await isErrorColored(balA)).toBe(true);
    await expect.poll(async () => money(await tile(page, "Below zero").innerText())).toBe(1);
    expect(await isErrorColored(tile(page, "Below zero"))).toBe(true);
    // Polled: "Below zero" is already 1 BEFORE the search narrows the summary (A is the only negative account), so
    // a single read here could still see the unfiltered total (t_2be95e14: 345.000 once, 65.000 a moment later).
    await expect.poll(async () => money(await tile(page, "Total balance").innerText())).toBe(65000);

    // Reconcile B (100.000 in the books).
    await openAccount(page, B);
    await expectDetailBalance(page, 100000);
    await expect(page.getByText("Never", { exact: true })).toBeVisible(); // Last reconciled
    await page.getByRole("button", { name: "Reconcile", exact: true }).click();
    dlg = dialogNamed(page, `Reconcile · ${B.name}`);
    await expect(dlg).toBeVisible();
    const actual = field(dlg, "Actual balance").getByRole("textbox");
    await expect(actual).toHaveValue(/^100[.,]000$/);
    const diff = dlg.getByText("Difference", { exact: true }).locator("xpath=following-sibling::*[1]");
    expect(money(await diff.innerText())).toBe(0);
    await expect(dlg.getByText(/The books match/)).toBeVisible();

    // The difference follows the typed figure live.
    await actual.fill("97500");
    await expect.poll(async () => money(await diff.innerText())).toBe(-2500);
    await expect(diff).toContainText("−");
    await expect(dlg.getByText("The difference will be recorded as an adjustment.")).toBeVisible();

    // Differing without a note: refused on the note field, nothing posted.
    await dlg.getByRole("button", { name: "Reconcile", exact: true }).click();
    await expect(field(dlg, "Note").getByText("A note is required")).toBeVisible();
    await expect(dlg).toBeVisible();
    expect(await apiBalance(page, B.id)).toBe(100000);

    // With a note it posts an adjustment and the balance equals the count.
    await field(dlg, "Note").getByRole("textbox").fill(`selisih ${m}`);
    await dlg.getByRole("button", { name: "Reconcile", exact: true }).click();
    await expect(page.getByText(/Reconciled — adjustment of −IDR\s?2,500 recorded/)).toBeVisible();
    await expect(dlg).toBeHidden();
    await expectDetailBalance(page, 97500);
    expect(await apiBalance(page, B.id)).toBe(97500);
    top = (await readStatement(page))[0];
    expect(top.kind).toBe("Adjustment");
    expect(top.amount).toBe(-2500);
    expect(top.after).toBe(97500);
    expect(top.desc).toContain(`selisih ${m}`);
    await expect(page.getByText("Never", { exact: true })).toHaveCount(0);

    // The statement's kind filter narrows to one kind (server-side), and back.
    expect((await readStatement(page)).length).toBe(3); // opening 0, transfer in, adjustment
    await pickEnum(page, page.getByRole("combobox", { name: "Kind" }), "Adjustment");
    await expect.poll(async () => (await readStatement(page)).map((r) => r.kind)).toEqual(["Adjustment"]);
    await pickEnum(page, page.getByRole("combobox", { name: "Kind" }), "Transfer");
    await expect.poll(async () => (await readStatement(page)).map((r) => r.amount)).toEqual([100000]);
    await pickEnum(page, page.getByRole("combobox", { name: "Kind" }), "All kinds");
    await expect.poll(async () => (await readStatement(page)).length).toBe(3);
  });

  test("scenario 4: archive is refused with a balance or while a warehouse takes into it; works at 0 and unused; restore brings it back", async ({
    page,
  }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    const C = await createAccount(page, "CASH", `Arsip C ${m}`, 10000);
    const D = await createAccount(page, "CASH", `Arsip D ${m}`, 0);
    const E = await createAccount(page, "BANK", `Arsip E ${m}`, 0);
    const wh = (
      await api<{ warehouse: { id: string } }>(page, "warehouse_iface.v1.WarehouseService/CreateWarehouse", {
        code: `WF${m}`,
        name: `Finance WH ${m}`,
      })
    ).warehouse;
    await setTakings(page, wh.id, D.id, "");

    try {
      // C holds 10.000: the confirm names the blocker, the server refuses.
      expectRefusal(page, "FinanceService/ArchiveAccount");
      await openAccount(page, C);
      await page.getByRole("button", { name: "Archive", exact: true }).click();
      let confirm = page.getByRole("alertdialog");
      await expect(confirm).toBeVisible();
      await expect(confirm.getByText(/This account still holds IDR\s?10,000/)).toBeVisible();
      await confirm.getByRole("button", { name: "Archive", exact: true }).click();
      await expect(page.getByText(/Only an account with a zero balance can be archived/)).toBeVisible();
      await expect(confirm).toBeHidden();
      expect((await getAccount(page, C.id)).status).toBe("ACCOUNT_STATUS_ACTIVE");

      // D is a warehouse's takings account: refused with finance.account_in_use.
      await openAccount(page, D);
      await expect(
        page.getByText("Used by warehouses", { exact: true }).locator("xpath=following-sibling::*[1]"),
      ).toHaveText("1");
      await page.getByRole("button", { name: "Archive", exact: true }).click();
      confirm = page.getByRole("alertdialog");
      await expect(confirm.getByText(/1 warehouse still posts its takings here/)).toBeVisible();
      await confirm.getByRole("button", { name: "Archive", exact: true }).click();
      await expect(page.getByText(/A warehouse still posts its takings to this account/)).toBeVisible();
      expect((await getAccount(page, D.id)).status).toBe("ACCOUNT_STATUS_ACTIVE");

      // Take C to zero; unused and at 0 it archives.
      await apiTransfer(page, C, E, 10000);
      await openAccount(page, C);
      await expectDetailBalance(page, 0);
      await page.getByRole("button", { name: "Archive", exact: true }).click();
      confirm = page.getByRole("alertdialog");
      await expect(confirm).toBeVisible();
      await expect(confirm.getByText(/still holds|still posts/)).toHaveCount(0);
      await confirm.getByRole("button", { name: "Archive", exact: true }).click();
      await expect(page.getByText("Account archived")).toBeVisible();
      expect((await getAccount(page, C.id)).status).toBe("ACCOUNT_STATUS_ARCHIVED");
      await expect(page.getByText("Archived", { exact: true }).first()).toBeVisible();
      // An archived account takes no new money: only Edit and Restore remain.
      await expect(page.getByRole("button", { name: "Restore", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
      for (const name of ["Transfer", "Capital in", "Capital out", "Reconcile", "Archive"]) {
        await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
      }

      // Gone from the default list; back with "Show archived".
      await page.goto("/finance/accounts");
      await page.getByRole("textbox", { name: /Search name, bank or number/ }).fill(m);
      await expect(page.getByRole("row", { name: new RegExp(escapeRe(D.name)) })).toBeVisible();
      await expect(page.getByRole("row", { name: new RegExp(escapeRe(C.name)) })).toHaveCount(0);
      await page.getByText("Show archived", { exact: true }).click();
      const rowC = page.getByRole("row", { name: new RegExp(escapeRe(C.name)) });
      await expect(rowC).toBeVisible();
      await expect(rowC.getByText("Archived", { exact: true })).toBeVisible();

      // Gone from the pickers: D's transfer target search offers E, not C.
      const pickerOffers = async (from: Acc) => {
        await openAccount(page, from);
        await page.getByRole("button", { name: "Transfer", exact: true }).click();
        const dlg = dialogNamed(page, "Transfer funds");
        const combo = field(dlg, "To").getByRole("combobox");
        await combo.click();
        await combo.fill(`Arsip`);
        await expect(option(page, E.name)).toBeVisible();
        await page.waitForTimeout(300);
        const names = await page.locator('[role="option"]').filter({ visible: true }).allInnerTexts();
        await combo.press("Escape"); // close the dropdown (it covers the footer), not the dialog
        await expect(option(page, E.name)).toBeHidden();
        await dlg.getByRole("button", { name: "Cancel" }).click();
        await expect(dlg).toBeHidden();
        return names.join("\n");
      };
      let offered = await pickerOffers(D);
      expect(offered).not.toContain(C.name);
      expect(offered, "the source account is never offered").not.toContain(D.name);

      // Restore brings it back to the list and the pickers.
      await openAccount(page, C);
      await page.getByRole("button", { name: "Restore", exact: true }).click();
      confirm = page.getByRole("alertdialog");
      await confirm.getByRole("button", { name: "Restore", exact: true }).click();
      await expect(page.getByText("Account restored")).toBeVisible();
      expect((await getAccount(page, C.id)).status).toBe("ACCOUNT_STATUS_ACTIVE");
      await expect(page.getByRole("button", { name: "Transfer", exact: true })).toBeVisible();
      await page.goto("/finance/accounts");
      await page.getByRole("textbox", { name: /Search name, bank or number/ }).fill(m);
      await expect(page.getByRole("row", { name: new RegExp(escapeRe(C.name)) })).toBeVisible();
      offered = await pickerOffers(D);
      expect(offered).toContain(C.name);
    } finally {
      await bestEffort(() => setTakings(page, wh.id, "", ""));
      await bestEffort(() => api(page, "warehouse_iface.v1.WarehouseService/ArchiveWarehouse", { id: wh.id }));
    }
  });

  test("scenario 5: takings on the main warehouse — cash sale to Kas (and its refund), non-cash sale to BCA", async ({
    page,
  }) => {
    const m = String(Date.now() % 1000000);
    const warehouseId = await activeWarehouseId(page);
    const Kas = await createAccount(page, "CASH", `Kas S5 ${m}`, 0);
    const Bca = await createAccount(page, "BANK", `BCA S5 ${m}`, 0);
    const prod = await seedProduct(page, m, 5000, 10);

    try {
      // Set both takings accounts on the warehouse detail page.
      await page.goto(`/warehouses/${warehouseId}`);
      const card = page.getByRole("heading", { name: "Takings accounts" }).locator("xpath=../..");
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: "Change" }).click();
      let dlg = dialogNamed(page, "Takings accounts");
      await expect(dlg).toBeVisible();
      await pickAccount(page, field(dlg, "Cash sales").getByRole("combobox"), Kas.name);
      await pickAccount(page, field(dlg, "Non-cash sales").getByRole("combobox"), Bca.name);
      await dlg.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Takings accounts saved")).toBeVisible();
      await expect(dlg).toBeHidden();
      await expect(card.getByText(Kas.name)).toBeVisible();
      await expect(card.getByText(Bca.name)).toBeVisible();

      // A cash sale lands on Kas: kind Sale, the sale number links to the order.
      const saleId = await sellOneAtPos(page, prod, 5000);
      const sale = (await api<{ sale: { saleNo?: string; total?: string } }>(page, "pos_iface.v1.SaleService/GetSale", { id: saleId })).sale;
      const total = Number(sale.total ?? 0);
      expect(total).toBe(5000);
      const saleRow = await waitForStatementRow(page, Kas, (r) => r.kind === "Sale");
      expect(saleRow.amount).toBe(total);
      expect(saleRow.desc).toContain(sale.saleNo!);
      expect(saleRow.links).toContain(`/orders/${saleId}`);
      await expectDetailBalance(page, total);
      await page.locator("table").last().getByRole("link", { name: sale.saleNo! }).click();
      await expect(page).toHaveURL(new RegExp(`/orders/${saleId}$`));

      // Its refund posts back out of Kas.
      await refundFromOrderPage(page, saleId);
      const refundRow = await waitForStatementRow(page, Kas, (r) => r.kind === "Refund");
      expect(refundRow.amount).toBe(-total);
      expect(refundRow.desc).toContain(`Refund of sale ${sale.saleNo}`);
      expect(refundRow.links).toContain(`/orders/${saleId}`);
      await expectDetailBalance(page, 0);

      // A non-cash sale lands on BCA, not on Kas.
      const sale2Id = await sellOneAtPos(page, prod, 5000, true);
      const sale2 = (await api<{ sale: { saleNo?: string; total?: string } }>(page, "pos_iface.v1.SaleService/GetSale", { id: sale2Id })).sale;
      const bcaRow = await waitForStatementRow(page, Bca, (r) => r.kind === "Sale");
      expect(bcaRow.amount).toBe(Number(sale2.total));
      expect(bcaRow.desc).toContain(sale2.saleNo!);
      await expectDetailBalance(page, Number(sale2.total));
      expect((await apiEntries(page, Kas.id)).filter((e) => e.saleId === sale2Id)).toHaveLength(0);
      expect(await apiBalance(page, Kas.id)).toBe(0);

      // The takings accounts are clearable from the same card.
      await page.goto(`/warehouses/${warehouseId}`);
      await card.getByRole("button", { name: "Change" }).click();
      dlg = dialogNamed(page, "Takings accounts");
      await expect(field(dlg, "Cash sales").getByRole("combobox")).toHaveValue(Kas.name);
      for (const label of ["Cash sales", "Non-cash sales"]) {
        await field(dlg, label).getByRole("button", { name: /clear/i }).click();
        await expect(field(dlg, label).getByRole("combobox")).toHaveValue("");
      }
      await dlg.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Takings accounts saved")).toBeVisible();
      await expect(card.getByText(/Not set — these sales are not posted/)).toHaveCount(2);
      const after = (
        (
          await api<{ warehouses?: Array<{ warehouseId: string; cashAccountId?: string; nonCashAccountId?: string }> }>(
            page,
            "finance_iface.v1.FinanceService/ListWarehouseAccounts",
            { limit: 1000 },
          )
        ).warehouses ?? []
      ).find((w) => w.warehouseId === warehouseId);
      expect(after, "the warehouse is listed").toBeDefined();
      expect(after!.cashAccountId ?? "").toBe("");
      expect(after!.nonCashAccountId ?? "").toBe("");
    } finally {
      await bestEffort(() => setTakings(page, warehouseId, "", ""));
      await bestEffort(() => api(page, "inventory_iface.v1.ProductService/ArchiveProduct", { id: prod.productId }));
    }
  });

  test("scenario 6: Pay dialog — part-pay from BCA dated yesterday, history, statement, reopen on outstanding, future refused, empty = outside", async ({
    page,
  }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    const Bca = await createAccount(page, "BANK", `BCA S6 ${m}`, 0);
    const s = await seedReceivedPo(page, m);
    const me = (await api<{ user: { name?: string; email?: string } }>(page, "user_iface.v1.AuthService/Me", {})).user;
    const yesterday = dayOffset(-1);
    const tomorrow = dayOffset(1);

    try {
      await page.goto(`/purchasing/${s.poId}`);
      await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();
      // Never paid: no payment history section yet.
      await expect(page.getByRole("heading", { name: "Payments", exact: true })).toHaveCount(0);

      await page.getByRole("button", { name: "Pay", exact: true }).click();
      let dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = () => field(dlg, "Amount").getByRole("textbox");
      await expect(amount()).toHaveValue(/^5[.,]000$/);
      await expectDate(field(dlg, "Payment date"), new Date());
      await amount().fill("3000");
      await pickAccount(page, field(dlg, "Paid from account").getByRole("combobox"), Bca.name);
      await fillDate(field(dlg, "Payment date"), yesterday);
      await field(dlg, "Note").getByRole("textbox").fill(`DP ${m}`);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(page.getByText("Pay ✓")).toBeVisible();
      await expect(dlg).toBeHidden();

      // Payment history: date, amount, account, note, who.
      await expect(page.getByRole("heading", { name: "Payments", exact: true })).toBeVisible();
      const hist = page.getByRole("heading", { name: "Payments", exact: true }).locator("xpath=..");
      const histRow = hist.locator("tbody tr").filter({ hasText: `DP ${m}` });
      await expect(histRow).toHaveCount(1);
      const cells = await histRow.locator("td").allInnerTexts();
      const yLabel = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(yesterday);
      expect(cells[0]).toBe(yLabel);
      expect(money(cells[1])).toBe(3000);
      expect(cells[2]).toBe(Bca.name);
      await expect(histRow.getByRole("link", { name: Bca.name })).toHaveAttribute("href", `/finance/accounts/${Bca.id}`);
      expect(cells[3]).toBe(`DP ${m}`);
      expect(cells[4]).toBe(me.name || me.email);
      let po = await getPo(page, s.poId);
      expect(Number(po.paidAmount ?? 0)).toBe(3000);

      // Reopened, the dialog shows what is STILL outstanding (t_6bb09f3d), fresh fields.
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      await expect(amount()).toHaveValue(/^2[.,]000$/);
      await expect(field(dlg, "Paid from account").getByRole("combobox")).toHaveValue("");
      await expectDate(field(dlg, "Payment date"), new Date());
      await expect(field(dlg, "Note").getByRole("textbox")).toHaveValue("");

      // A future date is refused (on the field; nothing recorded).
      await fillDate(field(dlg, "Payment date"), tomorrow);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(field(dlg, "Payment date").getByText("The date cannot be in the future")).toBeVisible();
      await expect(dlg).toBeVisible();
      po = await getPo(page, s.poId);
      expect(Number(po.paidAmount ?? 0)).toBe(3000);
      // ...and by the server too, whoever calls it.
      const refused = await apiRefused(page, "purchasing_iface.v1.PurchasePaymentService/PayPurchase", {
        purchaseOrderId: s.poId,
        amount: "1",
        paidOn: String(Math.floor(new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate()).getTime() / 1000)),
      });
      expect(refused).toContain("purchasing.paid_on_future");

      // Empty account = paid outside the accounts: recorded, nothing booked.
      await fillDate(field(dlg, "Payment date"), new Date());
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(dlg).toBeHidden();
      const outside = hist.locator("tbody tr").filter({ hasText: "Outside the accounts" });
      await expect(outside).toHaveCount(1);
      expect(money((await outside.locator("td").allInnerTexts())[1])).toBe(2000);
      po = await getPo(page, s.poId);
      expect(Number(po.paidAmount ?? 0)).toBe(5000);
      expect(Number(po.outstanding ?? 0)).toBe(0);

      // BCA's statement: one supplier payment, −3.000, naming the PO; nothing for the outside one.
      const payRow = await waitForStatementRow(page, Bca, (r) => r.kind === "Supplier payment");
      expect(payRow.amount).toBe(-3000);
      expect(payRow.desc).toContain(`Payment for ${po.poNo}`);
      expect(payRow.links).toContain(`/purchasing/${s.poId}`);
      expect(payRow.date.startsWith(yLabel), `paid yesterday (${yLabel}), statement shows ${payRow.date}`).toBe(true);
      expect((await readStatement(page)).filter((r) => r.kind === "Supplier payment")).toHaveLength(1);
      await expectDetailBalance(page, -3000);
      expect(await apiBalance(page, Bca.id)).toBe(-3000);
      await page.locator("table").last().getByRole("link", { name: po.poNo! }).click();
      await expect(page).toHaveURL(new RegExp(`/purchasing/${s.poId}$`));
    } finally {
      const cancel = page.getByRole("dialog").getByRole("button", { name: "Cancel" });
      if (await cancel.isVisible().catch(() => false)) await cancel.click();
      await bestEffort(() => api(page, "inventory_iface.v1.SupplierService/ArchiveSupplier", { id: s.supplierId }));
      await bestEffort(() => api(page, "inventory_iface.v1.ProductService/ArchiveProduct", { id: s.productId }));
    }
  });

  test("scenario 7: report — rows chain, transfers net to 0, totals and per-account closing match balances; month view; CSV", async ({
    page,
  }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    // A known pair for the account filter (transfers only net out when both sides are in).
    const X = await createAccount(page, "CASH", `Rep X ${m}`, 20000);
    const Y = await createAccount(page, "BANK", `Rep Y ${m}`, 0);
    await apiTransfer(page, X, Y, 5000);

    type Row = { label: string; opening: number; mov: number[]; change: number; closing: number };
    const parse = (c: string[]): Row => ({
      label: c[0],
      opening: money(c[1]),
      mov: c.slice(2, 9).map(money),
      change: money(c[9]),
      closing: money(c[10]),
    });
    const TRANSFERS = 4; // openingEntries, sales, saleRefunds, supplierPayments, transfers, ...
    const readReport = async () => {
      const t = page.locator("table").first();
      await expect(t.locator("tfoot tr")).toBeVisible();
      const body = await t
        .locator("tbody tr")
        .evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => (td as HTMLElement).innerText.trim())));
      const foot = await t
        .locator("tfoot tr")
        .evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => (td as HTMLElement).innerText.trim())));
      return { rows: body.filter((c) => c.length === 11).map(parse), total: parse(foot[0]) };
    };
    const readPerAccount = async () => {
      const t = page.locator("table").nth(1);
      await expect
        .poll(async () =>
          (await t.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => (tr.querySelector("td") as HTMLElement).innerText.trim()))).includes("—"),
        )
        .toBe(false);
      const raw = await t
        .locator("tbody tr")
        .evaluateAll((trs) => trs.map((tr) => Array.from(tr.querySelectorAll("td")).map((td) => (td as HTMLElement).innerText.trim())));
      return raw.filter((c) => c.length === 4).map((c) => ({ name: c[0], opening: money(c[1]), change: money(c[2]), closing: money(c[3]) }));
    };
    const checkRowsAddUp = (rows: Row[], total: Row) => {
      for (const r of rows) {
        expect(r.opening + r.mov.reduce((a, b) => a + b, 0), `${r.label}: opening + movements = closing`).toBe(r.closing);
        expect(r.closing - r.opening, `${r.label}: change`).toBe(r.change);
      }
      for (let i = 0; i + 1 < rows.length; i++) {
        expect(rows[i + 1].opening, `${rows[i].label} closing = ${rows[i + 1].label} opening`).toBe(rows[i].closing);
      }
      expect(total.opening).toBe(rows[0].opening);
      expect(total.closing).toBe(rows[rows.length - 1].closing);
      for (let k = 0; k < 7; k++) {
        expect(total.mov[k], `total column ${k}`).toBe(rows.reduce((a, r) => a + r.mov[k], 0));
      }
      expect(total.change).toBe(total.closing - total.opening);
    };

    const all = (
      await api<{ accounts?: ApiAccount[] }>(page, "finance_iface.v1.FinanceService/ListAccounts", {
        includeArchived: true,
        limit: 1000,
      })
    ).accounts ?? [];
    const balanceByName = new Map(all.map((a) => [a.name, Number(a.balance ?? 0)]));
    const sumBalances = all.reduce((a, x) => a + Number(x.balance ?? 0), 0);

    await page.goto("/finance/report");
    await expect(page.getByRole("heading", { name: "Finance report" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Group by" })).toContainText("Per day");
    const day = await readReport();
    expect(day.rows.length).toBeGreaterThan(0);
    checkRowsAddUp(day.rows, day.total);
    // Transfers between included accounts net to 0.
    expect(day.total.mov[TRANSFERS]).toBe(0);
    for (const r of day.rows) expect(r.mov[TRANSFERS], `${r.label} transfers`).toBe(0);
    // The range ends now: closing = what the accounts hold.
    expect(day.total.closing).toBe(sumBalances);
    const per = await readPerAccount();
    expect(per.length).toBeGreaterThan(0);
    for (const a of per) {
      expect(balanceByName.has(a.name), `per-account row ${a.name} is a known account`).toBe(true);
      expect(a.closing, `${a.name} closing = its balance`).toBe(balanceByName.get(a.name));
      expect(a.closing - a.opening).toBe(a.change);
    }
    expect(per.reduce((s, a) => s + a.closing, 0)).toBe(day.total.closing);
    // Earlier scenarios: the back-dated supplier payment is filed on yesterday.
    const yesterday = dayOffset(-1);
    if (yesterday.getMonth() === new Date().getMonth()) {
      const yLabel = new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(yesterday);
      const yRow = day.rows.find((r) => r.label === yLabel);
      expect(yRow, `a row for ${yLabel}`).toBeDefined();
      expect(yRow!.mov[3], "yesterday's supplier payments").toBeLessThan(0);
    }

    // CSV export downloads the rows + the total.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export CSV" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^finance-report-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = fs.readFileSync(await download.path(), "utf8").replace(/^\uFEFF/, "");
    const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== "");
    expect(lines[0]).toMatch(/Period/);
    expect(lines[0]).toMatch(/Closing/);
    expect(lines.length).toBe(1 + day.rows.length + 1);
    // The period is a text-guarded cell (="…", lib/csv.ts) so Excel keeps it as text.
    expect(lines[lines.length - 1]).toMatch(/^"=""Total"""/);
    expect(lines[1]).toMatch(/^"=""\d{4}-\d{2}-\d{2}"""/);
    expect(lines[lines.length - 1]).toContain(String(day.total.closing));

    // Month view: one row for this month, same closing.
    await pickEnum(page, page.getByRole("combobox", { name: "Group by" }), "Per month");
    await expect
      .poll(async () => (await readReport()).rows.length)
      .toBe(1);
    const month = await readReport();
    const monthLabel = new Intl.DateTimeFormat("en", { month: "long", year: "numeric" }).format(new Date());
    expect(month.rows[0].label).toBe(monthLabel);
    checkRowsAddUp(month.rows, month.total);
    expect(month.total.closing).toBe(day.total.closing);
    expect(month.total.opening).toBe(day.total.opening);
    expect(month.total.mov).toEqual(day.total.mov);

    // One account: its transfers no longer net out.
    await pickAccount(page, page.getByRole("combobox", { name: "Account" }), X.name);
    await expect.poll(async () => (await readPerAccount()).map((a) => a.name)).toEqual([X.name]);
    const onlyX = await readReport();
    expect(onlyX.total.mov[TRANSFERS]).toBe(-5000);
    expect(onlyX.total.closing).toBe(15000);
    expect((await readPerAccount())[0].closing).toBe(15000);
  });

  test("scenario 8: in Indonesian the finance pages and dialogs are Indonesian, with no raw i18n keys", async ({ page }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    const A = await createAccount(page, "CASH", `Kas ID ${m}`, 10000);
    const B = await createAccount(page, "BANK", `Bank ID ${m}`, 0);
    await apiTransfer(page, A, B, 1000);
    const warehouseId = await activeWarehouseId(page);
    const s = await seedReceivedPo(page, `${m}i`);
    // Name any refused API call in the output (the console fixture only says "400").
    page.on("response", async (r) => {
      if (r.url().includes("/api/") && r.status() >= 400) {
        console.log("API", r.status(), r.url(), (await r.text().catch(() => "")).slice(0, 200), r.request().postData()?.slice(0, 200));
      }
    });

    const RAW_KEY =
      /\b(?:finance|purchasing|common|nav|validation|serverErrors|errors|dashboard|inventory|pos|glossary|settings|warehouses?)\.[a-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*/;
    const noRawKeys = async (where: string) => {
      const text = await page.evaluate(() => document.body.innerText);
      expect(text.match(RAW_KEY)?.[0] ?? "", `raw i18n key on ${where}`).toBe("");
    };

    // Switch the language from the user menu.
    await page.goto("/");
    for (let i = 0; i < 2; i++) {
      if ((await page.evaluate(() => localStorage.getItem("justmart_lang"))) === "id") break;
      await page.getByRole("button", { name: /User menu|Menu pengguna/ }).click();
      await page.getByRole("menuitem", { name: /Language|Bahasa/ }).click();
      await page.keyboard.press("Escape");
    }
    expect(await page.evaluate(() => localStorage.getItem("justmart_lang"))).toBe("id");

    try {
      // Sidebar group.
      await page.getByRole("button", { name: "Keuangan", exact: true }).click();
      await expect(page.getByRole("link", { name: "Akun", exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: "Laporan", exact: true })).toBeVisible();

      // List + create drawer (with a validation error).
      await page.goto("/finance/accounts");
      await expect(page.getByRole("heading", { name: "Akun", exact: true })).toBeVisible();
      await expect(page.locator("dt").filter({ hasText: /^Total saldo$/ })).toBeVisible();
      await expect(page.locator("dt").filter({ hasText: /^Saldo minus$/ })).toBeVisible();
      await expect(page.getByText("Tampilkan arsip")).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Saldo", exact: true })).toBeVisible();
      await noRawKeys("account list");
      await page.getByRole("button", { name: "Akun baru" }).click();
      const drawer = dialogNamed(page, "Akun baru");
      await expect(drawer).toBeVisible();
      await expect(field(drawer, "Jenis").getByRole("combobox")).toContainText("Kas");
      await expect(field(drawer, "Saldo awal")).toBeVisible();
      await drawer.getByRole("button", { name: "Simpan" }).click();
      await expect(field(drawer, "Nama").getByText("Wajib diisi")).toBeVisible();
      await noRawKeys("new account drawer");
      await drawer.getByRole("button", { name: "Batal" }).click();
      await expect(drawer).toBeHidden();

      // Detail + statement + each owner dialog.
      await page.goto(`/finance/accounts/${A.id}`);
      await expect(page.getByRole("heading", { name: A.name, exact: true })).toBeVisible();
      await expect(page.getByText("Rincian akun")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Mutasi" })).toBeVisible();
      await expect(page.locator("table").last().getByText(`Transfer ke ${B.name}`)).toBeVisible();
      for (const name of ["Transfer", "Modal masuk", "Modal keluar", "Rekonsiliasi", "Ubah", "Arsipkan"]) {
        await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
      }
      await noRawKeys("account detail");

      await page.getByRole("button", { name: "Transfer", exact: true }).click();
      let dlg = dialogNamed(page, "Transfer dana");
      await expect(dlg).toBeVisible();
      await expect(field(dlg, "Ke")).toBeVisible();
      await expect(field(dlg, "Jumlah")).toBeVisible();
      await dlg.getByRole("button", { name: "Transfer", exact: true }).click();
      await expect(field(dlg, "Ke").getByText("Wajib diisi")).toBeVisible();
      await noRawKeys("transfer dialog");
      await dlg.getByRole("button", { name: "Batal" }).click();
      await expect(dlg).toBeHidden();

      await page.getByRole("button", { name: "Modal masuk", exact: true }).click();
      dlg = dialogNamed(page, `Modal masuk · ${A.name}`);
      await expect(dlg.getByText("Uang pribadi pemilik yang dimasukkan ke akun ini.")).toBeVisible();
      await noRawKeys("capital dialog");
      await dlg.getByRole("button", { name: "Batal" }).click();
      await expect(dlg).toBeHidden();

      await page.getByRole("button", { name: "Rekonsiliasi", exact: true }).click();
      dlg = dialogNamed(page, `Rekonsiliasi · ${A.name}`);
      await expect(field(dlg, "Saldo sebenarnya")).toBeVisible();
      await field(dlg, "Saldo sebenarnya").getByRole("textbox").fill("1");
      await dlg.getByRole("button", { name: "Rekonsiliasi", exact: true }).click();
      await expect(field(dlg, "Catatan").getByText("Catatan wajib diisi")).toBeVisible();
      await noRawKeys("reconcile dialog");
      await dlg.getByRole("button", { name: "Batal" }).click();
      await expect(dlg).toBeHidden();

      // A server refusal comes back translated.
      expectRefusal(page, "FinanceService/ArchiveAccount");
      await page.getByRole("button", { name: "Arsipkan", exact: true }).click();
      const confirm = page.getByRole("alertdialog");
      await expect(confirm.getByText(/^Akun ini masih berisi Rp\s?9\.000\./)).toBeVisible();
      await noRawKeys("archive confirm");
      await confirm.getByRole("button", { name: "Arsipkan", exact: true }).click();
      await expect(page.getByText(/Hanya akun bersaldo nol yang bisa diarsipkan/)).toBeVisible();
      await noRawKeys("archive refused toast");

      // Report.
      await page.goto("/finance/report");
      await expect(page.getByRole("heading", { name: "Laporan keuangan" })).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Periode" })).toBeVisible();
      await expect(page.getByRole("columnheader", { name: "Saldo akhir" }).first()).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Kelompokkan" })).toContainText("Per hari");
      await expect(page.getByText("Per akun sepanjang rentang")).toBeVisible();
      await noRawKeys("report");

      // Warehouse takings card + dialog.
      await page.goto(`/warehouses/${warehouseId}`);
      const card = page.getByRole("heading", { name: "Akun setoran penjualan" }).locator("xpath=../..");
      await expect(card).toBeVisible();
      await expect(card.getByText("Penjualan tunai", { exact: true })).toBeVisible();
      await card.getByRole("button", { name: "Ubah", exact: true }).click();
      dlg = dialogNamed(page, "Akun setoran penjualan");
      await expect(field(dlg, "Penjualan tunai")).toBeVisible();
      await expect(field(dlg, "Penjualan non-tunai")).toBeVisible();
      await noRawKeys("takings dialog");
      await dlg.getByRole("button", { name: "Batal" }).click();
      await expect(dlg).toBeHidden();

      // Restock Pay dialog.
      await page.goto(`/purchasing/${s.poId}`);
      await page.getByRole("button", { name: "Bayar", exact: true }).click();
      dlg = dialogNamed(page, "Catat pembayaran");
      await expect(dlg).toBeVisible();
      await expect(field(dlg, "Dibayar dari akun")).toBeVisible();
      await expect(field(dlg, "Tanggal bayar")).toBeVisible();
      await expect(field(dlg, "Dibayar dari akun").getByRole("combobox")).toHaveAttribute("placeholder", "Dibayar di luar akun");
      await fillDate(field(dlg, "Tanggal bayar"), dayOffset(1));
      await dlg.getByRole("button", { name: "Bayar", exact: true }).click();
      await expect(field(dlg, "Tanggal bayar").getByText("Tanggal tidak boleh di masa depan")).toBeVisible();
      await noRawKeys("pay dialog");
      await dlg.getByRole("button", { name: "Batal" }).click();
      await expect(dlg).toBeHidden();
    } finally {
      await page.evaluate(() => localStorage.setItem("justmart_lang", "en"));
      await bestEffort(() => api(page, "inventory_iface.v1.SupplierService/ArchiveSupplier", { id: s.supplierId }));
      await bestEffort(() => api(page, "inventory_iface.v1.ProductService/ArchiveProduct", { id: s.productId }));
    }
  });

  test("phone 390px: the list, detail and report pages fit the screen and use the phone layout", async ({ page }) => {
    const m = String(Date.now() % 1000000);
    await page.goto("/");
    const A = await createAccount(page, "CASH", `HP Kas ${m}`, 15000);
    const B = await createAccount(page, "EWALLET", `HP GoPay ${m}`, 0);
    await apiTransfer(page, A, B, 20000); // A goes to −5.000

    await page.setViewportSize({ width: 390, height: 844 });
    const noSideways = async (where: string) => {
      const o = await page.evaluate(() => {
        const main = document.querySelector("main");
        return {
          doc: document.documentElement.scrollWidth - window.innerWidth,
          main: main ? main.scrollWidth - main.clientWidth : 0,
        };
      });
      expect(o.doc, `${where}: page scrolls sideways`).toBeLessThanOrEqual(0);
      expect(o.main, `${where}: <main> scrolls sideways`).toBeLessThanOrEqual(0);
    };

    // List: one tappable row per account, no table.
    await page.goto("/finance/accounts");
    await page.getByRole("textbox", { name: /Search name, bank or number/ }).fill(m);
    const rowA = page.getByRole("button", { name: new RegExp(escapeRe(A.name)) });
    await expect(rowA).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp(escapeRe(B.name)) })).toBeVisible();
    await expect(page.locator("table")).toBeHidden();
    await expect(page.getByRole("button", { name: "New account" })).toBeVisible();
    const balA = rowA.locator("span").filter({ hasText: /IDR/ }).first();
    expect(money(await balA.innerText())).toBe(-5000);
    // Polled: the row can be read while the search's page is still arriving (t_2be95e14 saw it uncoloured once).
    await expect.poll(() => isErrorColored(balA)).toBe(true);
    await noSideways("account list");

    // Detail: actions wrap, statement as rows.
    await rowA.click();
    await expect(page).toHaveURL(new RegExp(`/finance/accounts/${A.id}$`));
    await expect(page.getByRole("heading", { name: A.name, exact: true })).toBeVisible();
    for (const name of OWNER_ACTIONS) {
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await expect(page.getByText(`Transfer to ${B.name}`).filter({ visible: true })).toBeVisible();
    await expect(page.locator("table")).toBeHidden();
    await noSideways("account detail");

    // A dialog on a phone still fits.
    await page.getByRole("button", { name: "Transfer", exact: true }).click();
    const dlg = dialogNamed(page, "Transfer funds");
    await expect(dlg).toBeVisible();
    await noSideways("transfer dialog");
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(dlg).toBeHidden();

    // Report: wide tables scroll inside their own box, the page does not.
    await page.goto("/finance/report");
    await expect(page.getByRole("heading", { name: "Finance report" })).toBeVisible();
    await expect(page.locator("table").first().locator("tfoot tr")).toBeVisible();
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
    await noSideways("report");
  });
});
