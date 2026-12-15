import type { APIRequestContext, Browser } from "@playwright/test";

import { expect, test } from "./_helpers";
import { call, createWarehouse, marker, ownerToken, rpc } from "./_saleReport";

// The scenario of acceptance row RESTOCK-3 (docs/acceptances/inventory/restock.md), whose Id is now carried
// by the Go port in backend/e2e/browser (san_e2e): an Admin (PHARMACIST) with access to two
// warehouses opens the create restock page and the TopBar warehouse select is there with a real width.
// With one warehouse the TopBar shows a read-only chip instead of the select, hence the second warehouse.

const PASSWORD = "Test1234!";

async function adminWithTwoWarehouses(request: APIRequestContext) {
  const owner = await ownerToken(request);
  const m = marker();
  const a = { code: `RA${m}`, id: await createWarehouse(request, owner, `RA${m}`, `Restock A ${m}`) };
  const b = { code: `RB${m}`, id: await createWarehouse(request, owner, `RB${m}`, `Restock B ${m}`) };
  const email = `rs3-admin-${m.toLowerCase()}@e2e.local`;
  const u = await call<{ user: { id: string } }>(request, owner, "user_iface.v1.UserService/CreateUser", {
    email,
    name: `RS3 Admin ${m}`,
    password: PASSWORD,
    role: "ROLE_PHARMACIST",
  });
  for (const w of [a, b]) {
    await call(request, owner, "warehouse_iface.v1.WarehouseService/GrantWarehouseAccess", {
      userId: u.user.id,
      warehouseId: w.id,
      isDefault: false,
    });
  }
  return { email, a, b };
}

async function pageAs(browser: Browser, request: APIRequestContext, email: string, warehouseId: string) {
  const r = await rpc(request, null, "user_iface.v1.AuthService/Login", { email, password: PASSWORD });
  expect(r.code, `login ${email}: ${r.message}`).toBe("ok");
  const baseURL = test.info().project.use.baseURL as string;
  const ctx = await browser.newContext({
    baseURL,
    storageState: {
      cookies: [],
      origins: [
        {
          origin: baseURL,
          localStorage: [
            { name: "justmart_access_token", value: String(r.body.accessToken) },
            { name: "justmart_refresh_token", value: String(r.body.refreshToken) },
            { name: "justmart_warehouse_id", value: warehouseId },
            { name: "justmart_lang", value: "en" },
          ],
        },
      ],
    },
  });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !/React Router Future Flag|404 \(Not Found\)/.test(msg.text())) errors.push(msg.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return { ctx, page, errors };
}

test.describe("restock: warehouse select", () => {
  test("admin with two warehouses sees the warehouse select on the create restock page", async ({
    browser,
    request,
  }) => {
    const { email, a } = await adminWithTwoWarehouses(request);
    const { ctx, page, errors } = await pageAs(browser, request, email, a.id);
    try {
      await page.goto("/purchasing/new");
      await expect(page).toHaveURL(/\/purchasing\/new$/);

      // The TopBar select is a button labelled "<code> · <name>" of the active warehouse.
      const select = page.getByRole("button", { name: new RegExp(`${a.code} · `) });
      await expect(select).toBeVisible();
      const box = await select.boundingBox();
      expect(box?.width ?? 0, "warehouse select width").toBeGreaterThan(0);
      expect(errors, "browser console errors").toEqual([]);
    } finally {
      await ctx.close();
    }
  });
});
