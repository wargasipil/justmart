import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Page widths on a desktop (San UI Kit 0.4.0, v2.0.4). Every file that renders
// AppShell.Page is classed here, in ONE place:
//   detail = a detail or document page (one record): width="detail", which the
//            kit draws at the full content width;
//   form   = a create / edit page: width="detail" around the kit's FormPage,
//            which keeps its own reading width (60rem);
//   reading = a short reading page (Profil, Notifikasi): width="form" (720 px);
//   list   = a list, dashboard or report: no width (full).
// A new page must be added here, so its width is a decision, not an accident.
// v2.1: the products split view opens ProductDetailPage as its full page, and
// Kategori (/products/categories) is CategoryDetail / CategoriesList.

type Kind = "detail" | "form" | "reading" | "list";

const PAGE_WIDTHS: Record<string, Kind> = {
  // Detail and document pages.
  "business/pharmacy/prescriptions/RxDetailPage.tsx": "detail",
  "business/restaurant/kitchen/VoidLogPage.tsx": "detail",
  "business/restaurant/recipes/IngredientPage.tsx": "detail",
  "business/restaurant/recipes/MenuItemPage.tsx": "detail",
  "core/routes/cashBank/AccountDetailPage.tsx": "detail",
  "core/routes/categories/CategoryDetail.tsx": "detail",
  "core/routes/customers/CustomerDetailPage.tsx": "detail",
  "core/routes/manufacturers/ManufacturerDetail.tsx": "detail",
  "core/routes/orders/OrderDetailPage.tsx": "detail",
  "core/routes/productDetail/ProductDetailPage.tsx": "detail",
  "core/routes/purchasing/PoDetailPage.tsx": "detail",
  "core/routes/shifts/ShiftReportPage.tsx": "detail",
  "core/routes/stock/CountPage.tsx": "detail",
  "core/routes/stock/parts/CountSheet.tsx": "detail",
  "core/routes/supplierReturns/ReturnDetailPage.tsx": "detail",
  "core/routes/suppliers/SupplierDetailPage.tsx": "detail",
  "core/routes/transfers/RequestDetailPage.tsx": "detail",
  "core/routes/transfers/TransferDetailPage.tsx": "detail",
  "core/routes/users/UserDetailPage.tsx": "detail",
  "core/routes/warehouses/WarehouseDetailPage.tsx": "detail",
  "core/routes/StatusPages.tsx": "detail",
  // Create / edit pages (FormPage keeps its reading width).
  "business/pharmacy/prescriptions/RxFormPage.tsx": "form",
  "core/routes/priceAgreements/NewAgreementPage.tsx": "form",
  "core/routes/products/form/FormView.tsx": "form",
  "core/routes/products/form/pages.tsx": "form",
  "core/routes/purchasing/PoFormPage.tsx": "form",
  "core/routes/supplierReturns/ReturnFormPage.tsx": "form",
  // Reading pages.
  "core/app/Bell.tsx": "reading",
  "core/routes/profile/ProfilePage.tsx": "reading",
  // Lists, dashboards, reports, settings.
  "business/pharmacy/prescriptions/RxListPage.tsx": "list",
  "business/restaurant/recipes/IngredientsPage.tsx": "list",
  "business/restaurant/reports/RestoAnalyticsPage.tsx": "list",
  "business/restaurant/reports/RestoDashboard.tsx": "list",
  "core/routes/analytics/AnalyticsPage.tsx": "list",
  "core/routes/cashBank/CashBankPage.tsx": "list",
  "core/routes/cashBank/CategoriesPage.tsx": "list",
  "core/routes/cashBank/RecapPage.tsx": "list",
  "core/routes/categories/CategoriesList.tsx": "list",
  "core/routes/customers/CustomersPage.tsx": "list",
  "core/routes/dashboard/DashboardPage.tsx": "list",
  "core/routes/fixedAssets/FixedAssetsPage.tsx": "list",
  "core/routes/manufacturers/ManufacturersList.tsx": "list",
  "core/routes/orders/OrdersPage.tsx": "list",
  "core/routes/priceAgreements/AgreementsPage.tsx": "list",
  "core/routes/products/ProductsPage.tsx": "list",
  "core/routes/purchasing/PurchasingPage.tsx": "list",
  "core/routes/reports/StatementPage.tsx": "list",
  "core/routes/settings/SettingsScreen.tsx": "list",
  "core/routes/shifts/ShiftsPage.tsx": "list",
  "core/routes/stock/pages.tsx": "list",
  "core/routes/supplierReturns/ReturnsListPage.tsx": "list",
  "core/routes/suppliers/SuppliersPage.tsx": "list",
  "core/routes/tax/TaxPage.tsx": "list",
  "core/routes/transfers/TransfersPage.tsx": "list",
  "core/routes/users/UsersPage.tsx": "list",
  "core/routes/warehouses/WarehousesPage.tsx": "list",
};

const SRC = dirname(fileURLToPath(import.meta.url));
const rel = (p: string) => relative(SRC, p).split(sep).join("/");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (/\.tsx$/.test(e.name) && !/\.(test|stories)\.tsx$/.test(e.name)) out.push(p);
  }
  return out;
}

// The width prop of every <AppShell.Page ...> opening tag in a file ("" = none).
function pageWidthsIn(text: string): string[] {
  // An opening tag may span lines; its props hold arrows ("=>"), so only a ">"
  // that is not part of "=>" ends it.
  return [...text.matchAll(/<AppShell\.Page\b((?:=>|[^>])*)>/g)].map((m) => /\bwidth="([^"]+)"/.exec(m[1]!)?.[1] ?? "");
}

const pageFiles = sources(SRC).filter((f) => /<AppShell\.Page\b/.test(readFileSync(f, "utf8")));

describe("page widths (kit 0.4.0)", () => {
  it("every page is classed in PAGE_WIDTHS @WIDTH-1", () => {
    const found = pageFiles.map(rel).sort();
    expect(found).toEqual(Object.keys(PAGE_WIDTHS).sort());
  });

  it("detail and document pages are full width, forms keep their reading width @WIDTH-1", () => {
    for (const f of pageFiles) {
      const name = rel(f);
      const text = readFileSync(f, "utf8");
      const widths = pageWidthsIn(text);
      expect(widths.length, name).toBeGreaterThan(0);
      switch (PAGE_WIDTHS[name]) {
        case "detail":
          expect(widths, name).toEqual(widths.map(() => "detail"));
          break;
        case "form":
          // The kit's FormPage keeps ~60rem inside the full-width page.
          expect(widths, name).toEqual(widths.map(() => "detail"));
          if (!name.endsWith("form/pages.tsx")) expect(text, name).toMatch(/<FormPage\b/);
          break;
        case "reading":
          expect(widths, name).toEqual(widths.map(() => "form"));
          break;
        case "list":
          for (const w of widths) expect(["", "full"], name).toContain(w);
          break;
      }
    }
  });
});
