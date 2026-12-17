import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { ImportProductStatus } from "@gen/inventory_iface/v1/product_pb";

import { changesText, productCheckRows } from "./check";
import { parseProducts, templateRows } from "./parse";

// A t() that shows the key and its values, so a test reads what was chosen.
const t = ((key: string, o?: Record<string, unknown>) => (o ? `${key}${JSON.stringify(o)}` : key)) as unknown as TFunction;

const sheet = (headers: string[], rows: string[][]) => ({
  headers,
  rows: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""]))),
});

describe("product import file", () => {
  it("reads the Indonesian headers, pack units and the prescription column only in a pharmacy @IMPORT-4", () => {
    const s = sheet(["sku", "nama", "satuan", "harga", "resep", "satuan_lain"], [
      ["AMX", "Amoxicillin", "tablet", "1.500", "ya", "strip:10:15.000; box:100:140000"],
      ["", "Tanpa SKU", "pcs", "100", "", ""],
      ["BAD", "Harga salah", "pcs", "abc", "", ""],
      ["U", "Satuan salah", "pcs", "100", "", "dus:1:100"],
    ]);
    const rx = parseProducts(s, t, true);
    expect(rx.kind).toBe("rows");
    if (rx.kind !== "rows") return;
    expect(rx.prescriptionColumn).toBe(true);
    expect(rx.rows[0]).toMatchObject({ row: 2, sku: "AMX", unitPrice: 1500, prescriptionRequired: true, error: undefined });
    expect(rx.rows[0].units).toEqual([
      { name: "strip", factor: 10, sellPrice: 15000 },
      { name: "box", factor: 100, sellPrice: 140000 },
    ]);
    expect(rx.rows[1].error).toBe("v2.products.imp.errRequired");
    expect(rx.rows[2].error).toBe("v2.products.imp.errPrice");
    expect(rx.rows[3].error).toContain("errUnitFactor");

    const retail = parseProducts(s, t, false);
    if (retail.kind !== "rows") throw new Error("rows expected");
    expect(retail.prescriptionColumn).toBe(false);
    expect(retail.rows[0].prescriptionRequired).toBe(false);

    expect(parseProducts(sheet(["sku", "nama"], []), t, false)).toEqual({ kind: "missing", columns: ["unit", "unit_price"] });
  });

  it("the template is the shop's own goods: retail has no prescription column @IMPORT-4", () => {
    const retail = templateRows(false);
    expect(retail.map((r) => r.nama)).toContain("Indomie Goreng");
    expect(retail.every((r) => !("resep" in r))).toBe(true);
    expect(String(retail[0].satuan_lain)).toMatch(/^dus:/);
    const pharmacy = templateRows(true);
    expect(pharmacy.every((r) => "resep" in r)).toBe(true);
  });
});

describe("Periksa: the server's verdict per row", () => {
  it("new, update with what changes, already the same, repeated, refused @IMPORT-7", () => {
    const s = sheet(["sku", "nama", "satuan", "harga"], [
      ["A", "Baru", "pcs", "100"],
      ["B", "Ubah", "pcs", "200"],
      ["", "Salah", "pcs", "1"],
      ["C", "Sama", "pcs", "300"],
      ["A", "Dobel", "pcs", "100"],
      ["D", "Ditolak", "box", "100"],
    ]);
    const parsed = parseProducts(s, t, false);
    if (parsed.kind !== "rows") throw new Error("rows expected");
    const sent = parsed.rows.filter((r) => !r.error);
    const res = {
      results: [
        { row: 0, status: ImportProductStatus.CREATED, changes: [], message: "" },
        { row: 1, status: ImportProductStatus.UPDATED, changes: ["price", "name"], message: "" },
        { row: 2, status: ImportProductStatus.UNCHANGED, changes: [], message: "" },
        { row: 3, status: ImportProductStatus.SKIPPED_DUPLICATE, changes: [], message: "" },
        { row: 4, status: ImportProductStatus.ERROR, changes: [], message: "import.base_unit_differs" },
      ],
    } as never;
    // A t() that knows the import's own error texts.
    const echo = t as unknown as (key: string, o?: Record<string, unknown>) => string;
    const tt = ((key: string, o?: Record<string, unknown>) => (key.startsWith("v2.products.imp.err.") ? `msg:${key}` : echo(key, o))) as unknown as TFunction;
    const rows = productCheckRows(parsed.rows, sent, res, tt, (r) => ({ sku: r.sku }), (m) => `raw:${m}`);
    expect(rows.map((r) => [r.line, r.status])).toEqual([
      [2, "new"],
      [3, "update"],
      [4, "error"],
      [5, "update"],
      [6, "error"],
      [7, "error"],
    ]);
    expect(rows[1].badge).toBe(changesText(["name", "price"], tt));
    expect(rows[3].badge).toBe("v2.products.imp.same");
    expect(rows[4].reason).toBe("msg:v2.products.imp.err.sku_repeated");
    expect(rows[5].reason).toBe("msg:v2.products.imp.err.base_unit_differs");
    // A message the import has no words for goes to the shared error text.
    const other = productCheckRows(parsed.rows.slice(0, 1), sent.slice(0, 1), { results: [{ row: 0, status: ImportProductStatus.ERROR, changes: [], message: "product.required" }] } as never, tt, () => ({}), (m) => `raw:${m}`);
    expect(other[0].reason).toBe("raw:product.required");
  });
});
