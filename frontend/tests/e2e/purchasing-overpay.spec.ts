import type { Locator, Page } from "@playwright/test";
import { expect, test as base } from "@playwright/test";

// Overpay cap on restock payments (owner decision 2026-12-08): a payment may
// not exceed what is still owed (ordered − paid − returned). The Pay dialog
// refuses it on the Amount field, and the server refuses it too
// (purchasing.overpay, FailedPrecondition, nothing written) whoever calls it.
// Paying ahead of delivery is fine: the ORDER total is the limit.
//
// One test per acceptance scenario on the card, plus the two edges the rule
// creates: the server's refusal reaching a dialog that was opened on an older
// outstanding, and an order paid ahead in full that is then delivered.
//
// "stale dialog" tests (owner decision 2026-12-08, card t_bb9dd5ae): a refused
// payment reloads the order, so the OPEN Pay dialog's outstanding figure and its
// cap follow the real amount owed, without closing or resetting the dialog.
//
// Every order is 10 × 500 = 5.000. Setup goes through the Connect JSON API;
// what is under test is driven through the UI (or, for scenario 4, the API).

// ------------------------------------------------------------------ fixture --

// _helpers.ts' rule (fail on any unexpected browser console error) plus the one
// thing it cannot express: a refusal the test drives on purpose. connect-go
// answers FailedPrecondition with HTTP 400 and the browser logs it as "Failed
// to load resource"; only the RPC named by expectRefusal is tolerated.
const CONSOLE_NOISE = [
  "Your focus-trap needs to have at least one focusable element",
  "404 (Not Found)",
  "React Router Future Flag Warning",
  "401 (Unauthorized)",
  "412 (Precondition Failed)",
  "429 (Too Many Requests)",
];

const refusals = new WeakMap<Page, string[]>();

/** The page is about to make a call the server will refuse on purpose. */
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

// ---------------------------------------------------------------- API setup --

const PAY_RPC = "PurchasePaymentService/PayPurchase";
const PAY = `purchasing_iface.v1.${PAY_RPC}`;

/** A Connect call from the page that must succeed. */
async function api<T = unknown>(page: Page, path: string, body: unknown): Promise<T> {
  const r = await apiCall(page, path, body);
  if (r.status >= 400) throw new Error(`${path}: ${r.status} ${r.body}`);
  return JSON.parse(r.body) as T;
}

/** A Connect call from the page that may be refused: status + raw body. */
async function apiCall(page: Page, path: string, body: unknown): Promise<{ status: number; body: string }> {
  return await page.evaluate(
    async ([p, b]: readonly [string, unknown]) => {
      const token = localStorage.getItem("justmart_access_token");
      if (!token) throw new Error("no access token");
      const res = await fetch(`/api/${p}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(b),
      });
      return { status: res.status, body: await res.text() };
    },
    [path, body] as const,
  );
}

/** A refused call made from Node (page.request), so the console stays clean. */
async function apiRefusedFromNode(page: Page, path: string, body: unknown): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem("justmart_access_token"));
  const res = await page.request.post(`/api/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    data: body,
  });
  expect(res.ok(), `${path} should be refused`).toBe(false);
  return await res.text();
}

type Acc = { id: string; name: string };

async function createBank(page: Page, name: string): Promise<Acc> {
  const r = await api<{ account: { id: string } }>(page, "finance_iface.v1.FinanceService/CreateAccount", {
    type: "ACCOUNT_TYPE_BANK",
    name,
    accountNumber: `77${Date.now() % 100000000}`,
    openingBalance: "0",
  });
  return { id: r.account.id, name };
}

async function balance(page: Page, id: string): Promise<number> {
  const a = await api<{ account: { balance?: string } }>(page, "finance_iface.v1.FinanceService/GetAccount", { id });
  return Number(a.account.balance ?? 0);
}

/** The supplier-payment entries booked on an account (money out = negative), sorted. */
async function bookedPayments(page: Page, accountId: string): Promise<number[]> {
  const r = await api<{ entries?: Array<{ kind: string; amount?: string }> }>(
    page,
    "finance_iface.v1.FinanceService/ListAccountEntries",
    { accountId, limit: 100 },
  );
  return (r.entries ?? [])
    .filter((e) => e.kind === "ENTRY_KIND_SUPPLIER_PAYMENT")
    .map((e) => Number(e.amount ?? 0))
    .sort((a, b) => a - b);
}

type Po = { poId: string; supplierId: string; productId: string; itemId: string };

/** A SENT restock order of 10 × 500 = 5.000; `receive` delivers all of it. */
async function seedPo(page: Page, marker: string, receive: boolean): Promise<Po> {
  const prod = await api<{ product: { id: string } }>(page, "inventory_iface.v1.ProductService/CreateProduct", {
    sku: `OVP-${marker}`,
    name: `Overpay Med ${marker}`,
    unit: "tablet",
    unitPrice: "700",
  });
  const sup = await api<{ supplier: { id: string } }>(page, "inventory_iface.v1.SupplierService/CreateSupplier", {
    code: `OVP${marker}`,
    name: `Overpay Supplier ${marker}`,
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
  const s = { poId: po.order.id, supplierId: sup.supplier.id, productId: prod.product.id, itemId: po.order.items[0].id };
  if (receive) await receiveAll(page, s, marker);
  return s;
}

async function receiveAll(page: Page, s: Po, marker: string): Promise<void> {
  await api(page, "purchasing_iface.v1.PurchaseReceiptService/CreateReceipt", {
    purchaseOrderId: s.poId,
    lines: [{ purchaseOrderItemId: s.itemId, qty: 10, batchNumber: `OVP-B-${marker}`, expiryDate: "2099-12-31" }],
  });
}

type ApiPo = { poNo?: string; status?: string; orderedTotal?: string; paidAmount?: string; outstanding?: string };

async function getPo(page: Page, id: string): Promise<ApiPo> {
  return (await api<{ order: ApiPo }>(page, "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder", { id })).order;
}

/** What the order looks like to the money checks: paid, outstanding, status. */
async function poMoney(page: Page, id: string): Promise<{ paid: number; outstanding: number; status: string }> {
  const po = await getPo(page, id);
  return { paid: Number(po.paidAmount ?? 0), outstanding: Number(po.outstanding ?? 0), status: po.status ?? "" };
}

/** The order's payment history amounts (ListSupplierPayments), sorted. */
async function paymentRows(page: Page, poId: string): Promise<number[]> {
  const r = await api<{ payments?: Array<{ amount?: string }> }>(
    page,
    "purchasing_iface.v1.PurchasePaymentService/ListSupplierPayments",
    { purchaseOrderId: poId, limit: 100 },
  );
  return (r.payments ?? []).map((p) => Number(p.amount ?? 0)).sort((a, b) => a - b);
}

async function payApi(page: Page, poId: string, amount: number, accountId = ""): Promise<void> {
  await api(page, PAY, { purchaseOrderId: poId, amount: String(amount), accountId });
}

async function cleanup(page: Page, s: Po | undefined): Promise<void> {
  if (!s) return;
  for (const [rpc, id] of [
    ["inventory_iface.v1.SupplierService/ArchiveSupplier", s.supplierId],
    ["inventory_iface.v1.ProductService/ArchiveProduct", s.productId],
  ] as const) {
    try {
      await api(page, rpc, { id });
    } catch {
      /* cleanup only */
    }
  }
}

// ------------------------------------------------------------------ helpers --

function marker(): string {
  return String(Date.now() % 1000000);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "IDR 2,000" / "Rp 2.000" → 2000, "-IDR 5" → -5. */
function money(text: string): number {
  const t = text.trim();
  const digits = t.replace(/[^0-9]/g, "");
  if (!digits) return 0;
  return /[-−]/.test(t) ? -Number(digits) : Number(digits);
}

/** A form field by its label (the label's parent is the Field.Root). */
function field(scope: Locator | Page, label: string): Locator {
  return scope
    .locator("label")
    .filter({ hasText: new RegExp(`^${escapeRe(label)}\\s*\\*?$`) })
    .first()
    .locator("xpath=..");
}

function dialogNamed(page: Page, title: string): Locator {
  return page.getByRole("dialog").filter({ hasText: title });
}

/** Pick an account in an AccountSelect (async search) by typing its name. */
async function pickAccount(page: Page, combo: Locator, name: string): Promise<void> {
  await combo.click();
  await combo.fill(name);
  // Inside a dialog the listbox portal sits under aria-hidden: no role query.
  const opt = page.locator('[role="option"]').filter({ visible: true }).filter({ hasText: name });
  await expect(opt).toBeVisible();
  await opt.click();
}

/** The figure under an Info label on the order page (e.g. "Outstanding"). */
function info(page: Page, label: string): Locator {
  return page.getByText(label, { exact: true }).first().locator("xpath=following-sibling::*[1]");
}

/** The order page's payment-history table rows. */
function historyRows(page: Page, heading = "Payments"): Locator {
  return page.getByRole("heading", { name: heading, exact: true }).locator("xpath=..").locator("tbody tr");
}

/** A figure in the open Pay dialog by its caption (e.g. "Outstanding"). */
function dialogFigure(dlg: Locator, label: string): Locator {
  return dlg.getByText(label, { exact: true }).first().locator("xpath=following-sibling::*[1]");
}

/** The status badge beside the order-number heading on the order page. */
function statusBadge(page: Page, poNo: string, label: string): Locator {
  return page.getByRole("heading", { name: poNo, exact: true }).locator("xpath=..").getByText(label, { exact: true });
}

/** Switch the UI to Indonesian from the user menu, as a user would. */
async function switchToIndonesian(page: Page): Promise<void> {
  await page.goto("/");
  for (let i = 0; i < 2; i++) {
    if ((await page.evaluate(() => localStorage.getItem("justmart_lang"))) === "id") break;
    await page.getByRole("button", { name: /User menu|Menu pengguna/ }).click();
    await page.getByRole("menuitem", { name: /Language|Bahasa/ }).click();
    await page.keyboard.press("Escape");
  }
  expect(await page.evaluate(() => localStorage.getItem("justmart_lang"))).toBe("id");
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** n days from the REAL now (the test machine's clock, which the server shares). */
function dayOffset(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Type a day into a FormField type="date" (Chakra DatePicker: the format its placeholder announces, then blur). */
async function fillDate(f: Locator, d: Date): Promise<void> {
  const input = f.locator("input").first();
  const ph = (await input.getAttribute("placeholder")) ?? "mm/dd/yyyy";
  const dd = pad2(d.getDate());
  const mm = pad2(d.getMonth() + 1);
  await input.fill(ph.toLowerCase().startsWith("dd") ? `${dd}/${mm}/${d.getFullYear()}` : `${mm}/${dd}/${d.getFullYear()}`);
  await input.blur();
}

/** Count PayPurchase requests the page sends from now on. */
function countPayRequests(page: Page): () => number {
  let n = 0;
  page.on("request", (r) => {
    if (r.url().includes(PAY_RPC)) n++;
  });
  return () => n;
}

/** A refused Connect body: its code and the stable token it carries. */
function refusal(body: string): { code: string; message: string } {
  const j = JSON.parse(body) as { code?: string; message?: string };
  return { code: j.code ?? "", message: j.message ?? "" };
}

/** Received order of 5.000 with 3.000 already paid from `acc` (booked). */
async function seedPartlyPaid(page: Page, m: string, acc: Acc): Promise<Po> {
  const s = await seedPo(page, m, true);
  await payApi(page, s.poId, 3000, acc.id);
  // The payment is booked on the account by the event bus, asynchronously.
  await expect.poll(() => bookedPayments(page, acc.id), { timeout: 20_000 }).toEqual([-3000]);
  expect(await balance(page, acc.id)).toBe(-3000);
  return s;
}

// ------------------------------------------------------------------- tests --

test.describe("restock Pay: no more than is still owed", () => {
  test("scenario 1: received 5.000 with 3.000 paid — typing 2.001 shows the overpay message on Amount and pays nothing", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const bca = await createBank(page, `BCA OVP1 ${m}`);
    let s: Po | undefined;
    try {
      s = await seedPartlyPaid(page, `${m}a`, bca);
      const payRequests = countPayRequests(page);

      await page.goto(`/purchasing/${s.poId}`);
      await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();
      await expect.poll(async () => money(await info(page, "Outstanding").innerText())).toBe(2000);
      await expect(historyRows(page)).toHaveCount(1);

      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Amount").getByRole("textbox");
      await expect(amount).toHaveValue(/^2[.,]000$/);
      await amount.fill("2001");
      await pickAccount(page, field(dlg, "Paid from account").getByRole("combobox"), bca.name);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();

      await expect(field(dlg, "Amount").getByText("More than what is still owed", { exact: true })).toBeVisible();
      await expect(dlg).toBeVisible();
      await expect(page.getByText("Pay ✓")).toHaveCount(0);
      expect(payRequests(), "the dialog refused it before calling the server").toBe(0);

      await dlg.getByRole("button", { name: "Cancel" }).click();
      await expect(dlg).toBeHidden();
      // Nothing paid: outstanding still 2.000, one history row, balance unchanged.
      expect(money(await info(page, "Outstanding").innerText())).toBe(2000);
      await expect(historyRows(page)).toHaveCount(1);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3000, outstanding: 2000, status: "PO_STATUS_RECEIVED" });
      expect(await paymentRows(page, s.poId)).toEqual([3000]);
      expect(await balance(page, bca.id)).toBe(-3000);
      expect(await bookedPayments(page, bca.id)).toEqual([-3000]);
    } finally {
      await cleanup(page, s);
    }
  });

  test("scenario 2: paying exactly the 2.000 left works, the received order closes and the Pay button is gone", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const bca = await createBank(page, `BCA OVP2 ${m}`);
    let s: Po | undefined;
    try {
      s = await seedPartlyPaid(page, `${m}b`, bca);

      await page.goto(`/purchasing/${s.poId}`);
      await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Amount").getByRole("textbox");
      // One rupiah over is refused first; the exact rest then goes through.
      await amount.fill("2001");
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(field(dlg, "Amount").getByText("More than what is still owed", { exact: true })).toBeVisible();
      await amount.fill("2000");
      await pickAccount(page, field(dlg, "Paid from account").getByRole("combobox"), bca.name);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(page.getByText("Pay ✓")).toBeVisible();
      await expect(dlg).toBeHidden();

      await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
      await expect(historyRows(page)).toHaveCount(2);
      expect(money(await info(page, "Outstanding").innerText())).toBe(0);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_CLOSED" });
      expect(await paymentRows(page, s.poId)).toEqual([2000, 3000]);
      await expect.poll(() => bookedPayments(page, bca.id), { timeout: 20_000 }).toEqual([-3000, -2000]);
      expect(await balance(page, bca.id)).toBe(-5000);

      // A settled order takes no more, whoever calls.
      const body = await apiRefusedFromNode(page, PAY, { purchaseOrderId: s.poId, amount: "1" });
      expect(refusal(body)).toEqual({ code: "failed_precondition", message: "purchasing.overpay" });
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_CLOSED" });
    } finally {
      await cleanup(page, s);
    }
  });

  test("scenario 3: paying ahead — a SENT (not received) order of 5.000 takes 5.000, then 1 more is refused", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    let s: Po | undefined;
    try {
      s = await seedPo(page, `${m}c`, false);

      await page.goto(`/purchasing/${s.poId}`);
      await expect(page.getByText("Sent", { exact: true }).first()).toBeVisible();
      expect(money(await info(page, "Outstanding").innerText())).toBe(5000);
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Amount").getByRole("textbox");
      await expect(amount).toHaveValue(/^5[.,]000$/);
      await amount.fill("5000");
      await dlg.getByRole("button", { name: "Pay", exact: true }).click(); // account empty = paid outside
      await expect(page.getByText("Pay ✓")).toBeVisible();
      await expect(dlg).toBeHidden();

      // Paid in full but nothing has arrived: still SENT, nothing left to pay.
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
      await expect(page.getByText("Sent", { exact: true }).first()).toBeVisible();
      await expect(historyRows(page)).toHaveCount(1);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_SENT" });

      const body = await apiRefusedFromNode(page, PAY, { purchaseOrderId: s.poId, amount: "1" });
      expect(refusal(body)).toEqual({ code: "failed_precondition", message: "purchasing.overpay" });
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_SENT" });
      expect(await paymentRows(page, s.poId)).toEqual([5000]);
    } finally {
      await cleanup(page, s);
    }
  });

  test("scenario 4: server side — PayPurchase over the API for more than is owed is refused with purchasing.overpay and changes nothing", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const bca = await createBank(page, `BCA OVP4 ${m}`);
    let s: Po | undefined;
    try {
      s = await seedPartlyPaid(page, `${m}d`, bca);

      expectRefusal(page, PAY_RPC);
      for (const [amount, accountId] of [
        ["2001", bca.id], // one rupiah over, posted from an account
        ["2001", ""], // ...and paid outside the accounts
        ["1000000000", bca.id], // far over
      ] as const) {
        const r = await apiCall(page, PAY, { purchaseOrderId: s.poId, amount, accountId });
        expect(r.status, `PayPurchase ${amount} (${accountId ? "account" : "outside"}) is refused`).toBeGreaterThanOrEqual(400);
        expect(refusal(r.body)).toEqual({ code: "failed_precondition", message: "purchasing.overpay" });
      }

      // Nothing written: no payment row, no money event, no status change.
      await page.waitForTimeout(2000); // give a (wrongly) enqueued event time to post
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3000, outstanding: 2000, status: "PO_STATUS_RECEIVED" });
      expect(await paymentRows(page, s.poId)).toEqual([3000]);
      expect(await bookedPayments(page, bca.id)).toEqual([-3000]);
      expect(await balance(page, bca.id)).toBe(-3000);

      await page.goto(`/purchasing/${s.poId}`);
      await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();
      await expect.poll(async () => money(await info(page, "Outstanding").innerText())).toBe(2000);
      await expect(historyRows(page)).toHaveCount(1);
    } finally {
      await cleanup(page, s);
    }
  });

  test("stale dialog, scenarios 1–2: someone else pays 500 while the dialog shows 2.000 — the refusal lands on Amount and the open dialog's Outstanding reloads to 1.500; 1.501 is then stopped by the dialog, 1.500 pays and closes the order", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const bca = await createBank(page, `BCA OVPS ${m}`);
    let s: Po | undefined;
    try {
      s = await seedPartlyPaid(page, `${m}e`, bca);
      const poNo = (await getPo(page, s.poId)).poNo ?? "";
      expect(poNo, "the order has a number").not.toBe("");

      await page.goto(`/purchasing/${s.poId}`);
      await expect(statusBadge(page, poNo, "Received")).toBeVisible();
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Amount").getByRole("textbox");
      const owed = dialogFigure(dlg, "Outstanding");
      await expect(amount).toHaveValue(/^2[.,]000$/);
      expect(money(await owed.innerText()), "the dialog opens on 2.000 owed").toBe(2000);

      // Someone else pays 500 while the dialog is open: 1.500 is left now.
      await payApi(page, s.poId, 500);
      const payRequests = countPayRequests(page);
      expectRefusal(page, PAY_RPC);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      const overpay = field(dlg, "Amount").getByText("More than what is still owed", { exact: true });
      await expect(overpay).toBeVisible();
      await expect(dlg).toBeVisible();
      expect(payRequests(), "the 2.000 went to the server, which refused it").toBe(1);
      await expect(page.getByText("purchasing.overpay")).toHaveCount(0);
      await expect(page.getByText("Pay ✓")).toHaveCount(0);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3500, outstanding: 1500, status: "PO_STATUS_RECEIVED" });
      expect(await paymentRows(page, s.poId)).toEqual([500, 3000]);
      expect(await bookedPayments(page, bca.id)).toEqual([-3000]);

      // The refusal reloads the order: the SAME open dialog now shows 1.500.
      await expect.poll(async () => money(await owed.innerText())).toBe(1500);
      await expect(dlg).toBeVisible();
      // Not closed and reopened: a reopen would reset the amount to the outstanding.
      await expect(amount).toHaveValue(/^2[.,]000$/);
      await expect(overpay, "the reload does not wipe the refusal's message").toBeVisible();
      await expect.poll(async () => money(await info(page, "Outstanding").innerText())).toBe(1500);

      // Scenario 2: the cap follows the real figure, so 1.501 never leaves the dialog...
      await amount.fill("1501");
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(overpay).toBeVisible();
      await page.waitForTimeout(1000); // a request, if one were sent, has gone out by now
      expect(payRequests(), "1.501 is stopped by the dialog itself").toBe(1);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3500, outstanding: 1500, status: "PO_STATUS_RECEIVED" });

      // ...and exactly 1.500 pays and closes the order.
      await amount.fill("1500");
      await pickAccount(page, field(dlg, "Paid from account").getByRole("combobox"), bca.name);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(page.getByText("Pay ✓")).toBeVisible();
      await expect(dlg).toBeHidden();
      expect(payRequests()).toBe(2);
      await expect(statusBadge(page, poNo, "Closed")).toBeVisible();
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
      await expect.poll(async () => money(await info(page, "Outstanding").innerText())).toBe(0);
      await expect(historyRows(page)).toHaveCount(3);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_CLOSED" });
      expect(await paymentRows(page, s.poId)).toEqual([500, 1500, 3000]);
      await expect.poll(() => bookedPayments(page, bca.id), { timeout: 20_000 }).toEqual([-3000, -1500]);
      expect(await balance(page, bca.id)).toBe(-4500);
    } finally {
      await cleanup(page, s);
    }
  });

  test("stale dialog in Indonesian (scenario 3): the open dialog's Tertunggak follows 2.000 → 1.500 after the refusal, 1.501 is stopped, 1.500 pays and closes", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    let s: Po | undefined;
    try {
      s = await seedPo(page, `${m}h`, true);
      await payApi(page, s.poId, 3000);
      const poNo = (await getPo(page, s.poId)).poNo ?? "";
      expect(poNo, "the order has a number").not.toBe("");
      await switchToIndonesian(page);

      await page.goto(`/purchasing/${s.poId}`);
      await expect(statusBadge(page, poNo, "Diterima")).toBeVisible();
      await expect.poll(async () => money(await info(page, "Tertunggak").innerText())).toBe(2000);
      await page.getByRole("button", { name: "Bayar", exact: true }).click();
      const dlg = dialogNamed(page, "Catat pembayaran");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Jumlah").getByRole("textbox");
      const owed = dialogFigure(dlg, "Tertunggak");
      await expect(amount).toHaveValue(/^2[.,]000$/);
      expect(money(await owed.innerText())).toBe(2000);

      await payApi(page, s.poId, 500); // someone else: 1.500 left
      const payRequests = countPayRequests(page);
      expectRefusal(page, PAY_RPC);
      await dlg.getByRole("button", { name: "Bayar", exact: true }).click();
      const overpay = field(dlg, "Jumlah").getByText("Melebihi sisa tagihan", { exact: true });
      await expect(overpay).toBeVisible();
      expect(payRequests(), "the 2.000 went to the server, which refused it").toBe(1);
      await expect.poll(async () => money(await owed.innerText())).toBe(1500);
      await expect(dlg).toBeVisible();
      await expect(amount).toHaveValue(/^2[.,]000$/);
      await expect(overpay).toBeVisible();
      await expect(page.getByText("purchasing.overpay")).toHaveCount(0);
      await expect(page.getByText("validation.overpay")).toHaveCount(0);

      await amount.fill("1501");
      await dlg.getByRole("button", { name: "Bayar", exact: true }).click();
      await expect(overpay).toBeVisible();
      await page.waitForTimeout(1000);
      expect(payRequests(), "1.501 is stopped by the dialog itself").toBe(1);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3500, outstanding: 1500, status: "PO_STATUS_RECEIVED" });

      await amount.fill("1500");
      await dlg.getByRole("button", { name: "Bayar", exact: true }).click();
      await expect(page.getByText("Bayar ✓")).toBeVisible();
      await expect(dlg).toBeHidden();
      await expect(statusBadge(page, poNo, "Selesai")).toBeVisible();
      await expect(page.getByRole("button", { name: "Bayar", exact: true })).toHaveCount(0);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_CLOSED" });
      expect(await paymentRows(page, s.poId)).toEqual([500, 1500, 3000]);
    } finally {
      await page.evaluate(() => localStorage.setItem("justmart_lang", "en"));
      await cleanup(page, s);
    }
  });

  test("stale dialog, a refusal that is not overpay (scenario 4): a payment date the server sees as in the future lands on Payment date, and the dialog stays usable and pays", async ({
    page,
  }) => {
    // The dialog itself stops a date after the BROWSER's today, so the server's
    // own check (purchasing.paid_on_future) is only reached when the PC's clock
    // runs ahead of the server's. Run the browser 3 days ahead and pick the real
    // day after tomorrow: past for the dialog, future for the server.
    const m = marker();
    await page.goto("/");
    let s: Po | undefined;
    try {
      s = await seedPo(page, `${m}i`, true);
      await payApi(page, s.poId, 3000);
      const poNo = (await getPo(page, s.poId)).poNo ?? "";
      expect(poNo, "the order has a number").not.toBe("");
      await page.clock.setFixedTime(new Date(Date.now() + 3 * DAY_MS));

      await page.goto(`/purchasing/${s.poId}`);
      await expect(statusBadge(page, poNo, "Received")).toBeVisible();
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Amount").getByRole("textbox");
      const owed = dialogFigure(dlg, "Outstanding");
      const paidOn = field(dlg, "Payment date");
      const future = paidOn.getByText("The date cannot be in the future", { exact: true });
      await expect(amount).toHaveValue(/^2[.,]000$/);
      const payRequests = countPayRequests(page);

      // A day after the browser's own today: the dialog stops it, no request.
      await fillDate(paidOn, dayOffset(4));
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(future).toBeVisible();
      await page.waitForTimeout(1000);
      expect(payRequests(), "a date after the browser's today never leaves the dialog").toBe(0);

      // The real day after tomorrow: the dialog lets it through, the server refuses.
      await fillDate(paidOn, dayOffset(2));
      const reload = page.waitForResponse((r) => r.url().includes("PurchaseOrderService/GetPurchaseOrder"));
      expectRefusal(page, PAY_RPC);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(future).toBeVisible();
      expect(payRequests(), "this one went to the server, which refused it").toBe(1);
      await reload; // the refusal reloads the order...
      // ...and the dialog is as the user left it: message on the date, none on Amount, figures unchanged.
      await expect(dlg).toBeVisible();
      await expect(future).toBeVisible();
      await expect(field(dlg, "Amount").getByText("More than what is still owed", { exact: true })).toHaveCount(0);
      await expect(page.getByText("purchasing.paid_on_future")).toHaveCount(0);
      await expect(page.getByText("Pay ✓")).toHaveCount(0);
      expect(money(await owed.innerText())).toBe(2000);
      await expect(amount).toHaveValue(/^2[.,]000$/);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3000, outstanding: 2000, status: "PO_STATUS_RECEIVED" });
      expect(await paymentRows(page, s.poId)).toEqual([3000]);

      // Usable: put the real today and pay.
      await fillDate(paidOn, dayOffset(0));
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(page.getByText("Pay ✓")).toBeVisible();
      await expect(dlg).toBeHidden();
      expect(payRequests()).toBe(2);
      await expect(statusBadge(page, poNo, "Closed")).toBeVisible();
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_CLOSED" });
      expect(await paymentRows(page, s.poId)).toEqual([2000, 3000]);
    } finally {
      await cleanup(page, s);
    }
  });

  test("stale dialog, someone else pays the whole rest: the refusal reloads the dialog to 0 owed, any amount is stopped, Cancel closes it on a CLOSED order", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    let s: Po | undefined;
    try {
      s = await seedPo(page, `${m}j`, true);
      await payApi(page, s.poId, 3000);
      const poNo = (await getPo(page, s.poId)).poNo ?? "";
      expect(poNo, "the order has a number").not.toBe("");

      await page.goto(`/purchasing/${s.poId}`);
      await expect(statusBadge(page, poNo, "Received")).toBeVisible();
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dlg = dialogNamed(page, "Record payment");
      await expect(dlg).toBeVisible();
      const amount = field(dlg, "Amount").getByRole("textbox");
      const owed = dialogFigure(dlg, "Outstanding");
      await expect(amount).toHaveValue(/^2[.,]000$/);

      await payApi(page, s.poId, 2000); // someone else settles it: the order closes
      const payRequests = countPayRequests(page);
      expectRefusal(page, PAY_RPC);
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      const overpay = field(dlg, "Amount").getByText("More than what is still owed", { exact: true });
      await expect(overpay).toBeVisible();
      await expect.poll(async () => money(await owed.innerText())).toBe(0);
      await expect(dlg).toBeVisible();
      expect(payRequests()).toBe(1);

      await amount.fill("1");
      await dlg.getByRole("button", { name: "Pay", exact: true }).click();
      await expect(overpay).toBeVisible();
      await page.waitForTimeout(1000);
      expect(payRequests(), "nothing is owed, so even 1 is stopped by the dialog").toBe(1);

      await dlg.getByRole("button", { name: "Cancel" }).click();
      await expect(dlg).toBeHidden();
      await expect(statusBadge(page, poNo, "Closed")).toBeVisible();
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 5000, outstanding: 0, status: "PO_STATUS_CLOSED" });
      expect(await paymentRows(page, s.poId)).toEqual([2000, 3000]);
    } finally {
      await cleanup(page, s);
    }
  });

  test("paid ahead in full, then delivered in full: the order stays RECEIVED (accepted, owner decision 2026-12-08)", async ({
    page,
  }) => {
    // CLAUDE.md, PO state machine: only a payment closes an order; a receipt
    // only recomputes the delivery status. With overpay refused, an order paid
    // in full before delivery has no later payment to close it, so it stays
    // RECEIVED. The owner accepted this; change this test if that changes.
    const m = marker();
    await page.goto("/");
    let s: Po | undefined;
    try {
      s = await seedPo(page, `${m}f`, false);
      await payApi(page, s.poId, 5000);
      await receiveAll(page, s, `${m}f`);
      const poNo = (await getPo(page, s.poId)).poNo ?? "";
      expect(poNo, "the order has a number").not.toBe("");

      await page.goto(`/purchasing/${s.poId}`);
      // Wait for the order to render before asserting an absence (a Pay button
      // that is not there yet would otherwise pass vacuously). The status badge
      // sits beside the order-number heading.
      const head = page.getByRole("heading", { name: poNo, exact: true }).locator("xpath=..");
      await expect(head.getByText("Received", { exact: true })).toBeVisible();
      await expect.poll(async () => money(await info(page, "Outstanding").innerText())).toBe(0);
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);
      const after = await poMoney(page, s.poId);
      expect({ paid: after.paid, outstanding: after.outstanding }).toEqual({ paid: 5000, outstanding: 0 });
      expect(after.status, "paid in full ahead, then fully received").toBe("PO_STATUS_RECEIVED");
    } finally {
      await cleanup(page, s);
    }
  });

  test("scenario 5: in Indonesian the Amount field reads \"Melebihi sisa tagihan\" (dialog and server refusal)", async ({
    page,
  }) => {
    const m = marker();
    await page.goto("/");
    const bca = await createBank(page, `BCA OVPID ${m}`);
    let s: Po | undefined;
    try {
      s = await seedPartlyPaid(page, `${m}g`, bca);

      // Switch the language from the user menu (as a user would).
      await switchToIndonesian(page);

      await page.goto(`/purchasing/${s.poId}`);
      await expect.poll(async () => money(await info(page, "Tertunggak").innerText())).toBe(2000);
      await page.getByRole("button", { name: "Bayar", exact: true }).click();
      const dlg = dialogNamed(page, "Catat pembayaran");
      await expect(dlg).toBeVisible();
      const amountField = field(dlg, "Jumlah");
      await amountField.getByRole("textbox").fill("2001");
      await dlg.getByRole("button", { name: "Bayar", exact: true }).click();
      await expect(amountField.getByText("Melebihi sisa tagihan", { exact: true })).toBeVisible();

      // The server's refusal lands on the same field, in the same words.
      await payApi(page, s.poId, 1); // 1.999 left now; the dialog still allows 2.000
      await amountField.getByRole("textbox").fill("2000");
      expectRefusal(page, PAY_RPC);
      await dlg.getByRole("button", { name: "Bayar", exact: true }).click();
      await expect(amountField.getByText("Melebihi sisa tagihan", { exact: true })).toBeVisible();
      await expect(page.getByText("purchasing.overpay")).toHaveCount(0);
      await expect(page.getByText("validation.overpay")).toHaveCount(0);
      expect(await poMoney(page, s.poId)).toEqual({ paid: 3001, outstanding: 1999, status: "PO_STATUS_RECEIVED" });
      await dlg.getByRole("button", { name: "Batal" }).click();
      await expect(dlg).toBeHidden();
    } finally {
      await page.evaluate(() => localStorage.setItem("justmart_lang", "en"));
      await cleanup(page, s);
    }
  });
});
