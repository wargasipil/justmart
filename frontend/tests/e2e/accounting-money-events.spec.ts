import type { Page } from "@playwright/test";

import { expect, test } from "./_helpers";

// Keuangan backend slice (finance service + event bus + money events).
//
// CompleteSale / RefundSale / PayPurchase now write a money event into
// event_outbox in the same transaction, and an in-process bus applies it to the
// Keuangan ledger. There is no Keuangan UI yet, so the first two tests are
// REGRESSION checks: with no account set up (a fresh shop), the POS sale, the
// refund from the order page and a payment from the restock order's Pay dialog
// must behave exactly as before. The third test goes one step further through
// the public API: once a warehouse names a cash account, the same three actions
// must land in that account's ledger (proves the bus actually delivers on a
// running server, not just in unit tests).
//
// Setup goes through the Connect JSON API (it is not what is under test);
// the actions under test go through the UI.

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

type Product = { productId: string; sku: string; name: string };

async function seedProduct(page: Page, marker: string, price: number, qty: number): Promise<Product> {
  await page.goto("/");
  const sku = `FIN-${marker}`;
  const name = `Finance Med ${marker}`;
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
    batchNumber: `FIN-B-${marker}`,
    expiryDate: "2099-12-31",
    costPrice: "1000",
    initialQuantity: String(qty),
  });
  return { productId: prod.id, sku, name };
}

async function readyStock(page: Page, productId: string): Promise<number> {
  const p = (
    await api<{ product: { readyStock?: string } }>(page, "inventory_iface.v1.ProductService/GetProduct", {
      id: productId,
    })
  ).product;
  return Number(p.readyStock ?? 0);
}

/** Sell one unit of the product at the POS (UI), cash, paid exactly. Returns the sale id. */
async function sellOneAtPos(page: Page, p: Product, price: number): Promise<string> {
  await page.goto("/pos");
  await page.waitForLoadState("networkidle");
  await page.getByPlaceholder(/search (medicine|product)|cari/i).fill(p.sku);
  await page.waitForTimeout(400);
  await page.getByText(p.name).first().click();
  // The cart holds the line (an add clears the search box, so "search row +
  // cart row" only held while the catalog was small enough to list it).
  await expect(page.getByText(/^1 items?$/)).toBeVisible();
  await page.getByText(/^Paid$|^Bayar$/).locator("..").getByRole("textbox").fill(String(price));
  await page.keyboard.press("F8");
  const receipt = page.getByRole("dialog");
  await expect(receipt).toBeVisible({ timeout: 5000 });
  await expect(receipt.getByText(p.name)).toBeVisible();

  type Sale = { id: string; status?: string; items?: Array<{ productId: string }> };
  const sales = await api<{ sales?: Sale[] }>(page, "pos_iface.v1.SaleService/ListSales", {
    query: p.name,
    limit: 5,
  });
  const sale = (sales.sales ?? []).find((s) => (s.items ?? []).some((it) => it.productId === p.productId));
  expect(sale, "the completed sale is listed").toBeDefined();
  return sale!.id;
}

/** Refund the whole order from its order page (UI), goods returned to stock. */
async function refundFromOrderPage(page: Page, saleId: string): Promise<void> {
  await page.goto(`/orders/${saleId}`);
  await expect(page.getByText("Completed", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Refund", exact: true }).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Refund order" }).click();
  await expect(page.getByText("Order refunded")).toBeVisible();
  await expect(page.getByText("Refunded", { exact: true })).toBeVisible();
  await expect(page.getByText("Amount refunded")).toBeVisible();
}

type Po = { poId: string; supplierId: string; productId: string };

/** A received restock order of 10 × 500 = 5,000 owed to the supplier. */
async function seedReceivedPo(page: Page, marker: string): Promise<Po> {
  await page.goto("/");
  const prod = await api<{ product: { id: string } }>(page, "inventory_iface.v1.ProductService/CreateProduct", {
    sku: `FINPO-${marker}`,
    name: `Finance PO Med ${marker}`,
    unit: "tablet",
    unitPrice: "700",
  });
  const sup = await api<{ supplier: { id: string } }>(page, "inventory_iface.v1.SupplierService/CreateSupplier", {
    code: `FIN${marker}`,
    name: `Finance Supplier ${marker}`,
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
        batchNumber: `FINPO-B-${marker}`,
        expiryDate: "2099-12-31",
      },
    ],
  });
  return { poId: po.order.id, supplierId: sup.supplier.id, productId: prod.product.id };
}

async function getPo(page: Page, id: string) {
  return (
    await api<{ order: { paidAmount?: string; outstanding?: string; status?: string } }>(
      page,
      "purchasing_iface.v1.PurchaseOrderService/GetPurchaseOrder",
      { id },
    )
  ).order;
}

/**
 * Record a payment from the order's Pay dialog, leaving the account picker
 * empty (= paid outside the accounts). The Amount label carries a required
 * marker since the dialog moved to <FormField>, so match the label, not its text.
 */
async function payFromDialog(page: Page, amount: number | null): Promise<void> {
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Record payment")).toBeVisible();
  if (amount !== null) {
    await dialog.locator("label").filter({ hasText: /^Amount\s*\*?$/ }).locator("..").getByRole("textbox").fill(String(amount));
  }
  await dialog.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function archive(page: Page, path: string, id: string): Promise<void> {
  try {
    await api(page, path, { id });
  } catch {
    /* best effort */
  }
}

test.describe("accounting backend: money events", () => {
  test("scenario 2: a cash sale completed at the POS and refunded from the order page works as on the baseline", async ({
    page,
  }) => {
    const marker = String(Date.now());
    const p = await seedProduct(page, marker, 5000, 10);
    try {
      const saleId = await sellOneAtPos(page, p, 5000);
      expect(await readyStock(page, p.productId)).toBe(9);

      await refundFromOrderPage(page, saleId);

      const sale = (
        await api<{ sale: { status?: string; refundAmount?: string } }>(page, "pos_iface.v1.SaleService/GetSale", {
          id: saleId,
        })
      ).sale;
      expect(sale.status).toBe("SALE_STATUS_REFUNDED");
      expect(Number(sale.refundAmount ?? 0)).toBe(5000);
      // Restock switch defaults on: the unit goes back on the shelf.
      expect(await readyStock(page, p.productId)).toBe(10);
    } finally {
      await archive(page, "inventory_iface.v1.ProductService/ArchiveProduct", p.productId);
    }
  });

  test("scenario 3: a payment recorded from the Pay dialog updates paid and outstanding as on the baseline", async ({
    page,
  }) => {
    const marker = String(Date.now());
    const s = await seedReceivedPo(page, marker);
    try {
      await page.goto(`/purchasing/${s.poId}`);
      await expect(page.getByText("Received", { exact: true }).first()).toBeVisible();

      // Part payment: 3,000 of 5,000.
      await payFromDialog(page, 3000);
      await expect(page.getByText("Pay ✓")).toBeVisible();
      let po = await getPo(page, s.poId);
      expect(Number(po.paidAmount ?? 0)).toBe(3000);
      expect(Number(po.outstanding ?? 0)).toBe(2000);
      expect(po.status).toBe("PO_STATUS_RECEIVED");
      // The header's Outstanding figure re-renders from the refetched order.
      const outstandingInfo = page
        .getByText("Outstanding", { exact: true })
        .filter({ visible: true })
        .first()
        .locator("..");
      await expect(outstandingInfo).toContainText(/(^|[^0-9])2[.,]000/);

      // Pay off the rest (typed explicitly: see the next test for why the
      // dialog's own default can't be trusted). Paid in full + fully received
      // closes the order and the Pay button goes away.
      await payFromDialog(page, 2000);
      po = await getPo(page, s.poId);
      expect(Number(po.paidAmount ?? 0)).toBe(5000);
      expect(Number(po.outstanding ?? 0)).toBe(0);
      expect(po.status).toBe("PO_STATUS_CLOSED");
      await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Pay", exact: true })).toHaveCount(0);

      // Each payment is kept as its own history row, paid outside the accounts.
      const hist = await api<{ payments?: Array<{ amount: string; accountId?: string }> }>(
        page,
        "purchasing_iface.v1.PurchasePaymentService/ListSupplierPayments",
        { purchaseOrderId: s.poId },
      );
      const amounts = (hist.payments ?? []).map((x) => Number(x.amount)).sort((a, b) => a - b);
      expect(amounts).toEqual([2000, 3000]);
      expect((hist.payments ?? []).every((x) => !x.accountId)).toBe(true);
    } finally {
      await archive(page, "inventory_iface.v1.SupplierService/ArchiveSupplier", s.supplierId);
      await archive(page, "inventory_iface.v1.ProductService/ArchiveProduct", s.productId);
    }
  });

  // Regression (t_6bb09f3d): PayDialog used to seed its amount once with
  // useState and stay mounted, so a second open showed the amount typed LAST
  // time instead of what is still owed — accept it and the supplier was
  // overpaid (5,000 owed, 3,000 + 3,000 paid). It now resets on open
  // (useResetOnOpen, the "dialog form resets on open" HARD RULE).
  test("the Pay dialog re-opens on what is still outstanding, not the last amount typed", async ({ page }) => {
    const marker = String(Date.now());
    const s = await seedReceivedPo(page, `${marker}c`);
    try {
      await page.goto(`/purchasing/${s.poId}`);
      await payFromDialog(page, 3000);
      await expect(page.getByText("Pay ✓")).toBeVisible();

      await page.getByRole("button", { name: "Pay", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Record payment")).toBeVisible();
      const amount = dialog.locator("label").filter({ hasText: /^Amount\s*\*?$/ }).locator("..").getByRole("textbox");
      await expect(amount).toHaveValue(/^2[.,]000$/);
    } finally {
      // Never submit the second payment: leave the order at 3,000 paid.
      const cancel = page.getByRole("dialog").getByRole("button", { name: "Cancel" });
      if (await cancel.isVisible().catch(() => false)) await cancel.click();
      await archive(page, "inventory_iface.v1.SupplierService/ArchiveSupplier", s.supplierId);
      await archive(page, "inventory_iface.v1.ProductService/ArchiveProduct", s.productId);
    }
  });

  test("with a cash account on the warehouse, the sale, its refund and a supplier payment post to that account", async ({
    page,
  }) => {
    const marker = String(Date.now());
    await page.goto("/");
    const warehouseId = await page.evaluate(() => localStorage.getItem("justmart_warehouse_id") ?? "");
    expect(warehouseId, "global.setup persisted an active warehouse").not.toBe("");

    const account = (
      await api<{ account: { id: string } }>(page, "finance_iface.v1.FinanceService/CreateAccount", {
        type: "ACCOUNT_TYPE_CASH",
        name: `Laci kas e2e ${marker}`,
      })
    ).account;
    await api(page, "finance_iface.v1.FinanceService/SetWarehouseAccounts", {
      warehouseId,
      cashAccountId: account.id,
    });

    type Entry = { kind: string; amount?: string; saleId?: string; supplierPaymentId?: string };
    const entries = async (): Promise<Entry[]> =>
      (
        await api<{ entries?: Entry[] }>(page, "finance_iface.v1.FinanceService/ListAccountEntries", {
          accountId: account.id,
          limit: 50,
        })
      ).entries ?? [];
    const balance = async (): Promise<number> =>
      Number(
        (
          await api<{ account: { balance?: string } }>(page, "finance_iface.v1.FinanceService/GetAccount", {
            id: account.id,
          })
        ).account.balance ?? 0,
      );

    const p = await seedProduct(page, marker, 5000, 10);
    const po = await seedReceivedPo(page, `${marker}b`);
    try {
      const saleId = await sellOneAtPos(page, p, 5000);
      await expect
        .poll(async () => (await entries()).filter((e) => e.kind === "ENTRY_KIND_SALE" && e.saleId === saleId).length, {
          timeout: 15_000,
        })
        .toBe(1);
      expect(await balance()).toBe(5000);

      await refundFromOrderPage(page, saleId);
      await expect
        .poll(
          async () =>
            (await entries())
              .filter((e) => e.kind === "ENTRY_KIND_SALE_REFUND" && e.saleId === saleId)
              .map((e) => Number(e.amount)),
          { timeout: 15_000 },
        )
        .toEqual([-5000]);
      expect(await balance()).toBe(0);

      // No account picker in the Pay dialog yet, so the account rides on the API.
      await api(page, "purchasing_iface.v1.PurchasePaymentService/PayPurchase", {
        purchaseOrderId: po.poId,
        amount: "1500",
        accountId: account.id,
      });
      await expect
        .poll(
          async () =>
            (await entries()).filter((e) => e.kind === "ENTRY_KIND_SUPPLIER_PAYMENT").map((e) => Number(e.amount)),
          { timeout: 15_000 },
        )
        .toEqual([-1500]);
      expect(await balance()).toBe(-1500);
      // Exactly three postings besides the account's zero opening row:
      // nothing applied twice.
      const all = await entries();
      expect(all.filter((e) => e.kind === "ENTRY_KIND_OPENING_BALANCE").map((e) => Number(e.amount ?? 0))).toEqual([0]);
      expect(all.filter((e) => e.kind !== "ENTRY_KIND_OPENING_BALANCE").length).toBe(3);
    } finally {
      await api(page, "finance_iface.v1.FinanceService/SetWarehouseAccounts", {
        warehouseId,
        cashAccountId: "",
      }).catch(() => undefined);
      await archive(page, "inventory_iface.v1.SupplierService/ArchiveSupplier", po.supplierId);
      await archive(page, "inventory_iface.v1.ProductService/ArchiveProduct", po.productId);
      await archive(page, "inventory_iface.v1.ProductService/ArchiveProduct", p.productId);
    }
  });
});
