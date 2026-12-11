import fs from "node:fs";

import { expect, test } from "./_helpers";

// Scenario 7 of the protobuf-es v2 migration card: the Dashboard and the old
// analytics pages must show the same figures as the previous build on the same
// data. Not a test on its own: with PBV2_FIGURES_OUT set it writes the rendered
// text of every figure page to that file, so running it once on each build
// against the SAME database (back to back, nothing written in between) and
// diffing the two files is the comparison. Skipped otherwise.

const PAGES = [
  "/",
  "/analytics/daily",
  "/analytics/product",
  "/analytics/user",
  "/my-performance",
  "/orders",
  "/products",
  "/purchasing/all",
  "/purchasing/suppliers",
  "/inventory/suppliers",
  "/inventory/batches",
  "/inventory/movements",
  "/finance/accounts",
  "/finance/report",
];

test("capture: the rendered figures of the dashboard and the report pages", async ({ page }) => {
  const out = process.env.PBV2_FIGURES_OUT;
  test.skip(!out, "set PBV2_FIGURES_OUT to capture");
  test.setTimeout(180_000);
  const captured: Record<string, string> = {};
  for (const url of PAGES) {
    await page.goto(url);
    await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(800);
    const main = page.locator("main");
    await expect(main).toBeVisible();
    captured[url] = (await main.innerText()).replace(/\r/g, "");
  }
  // The daily analytics Graph tab: the chart's axis and legend text.
  await page.goto("/analytics/daily");
  await page.waitForLoadState("networkidle", { timeout: 10_000 }).catch(() => {});
  const graph = page.getByRole("tab", { name: /Graph|Grafik/ });
  if (await graph.count()) {
    await graph.first().click();
    await page.waitForTimeout(1000);
    captured["/analytics/daily#graph"] = (await page.locator("main").innerText()).replace(/\r/g, "");
  }
  fs.writeFileSync(out!, JSON.stringify(captured, null, 2));
});
