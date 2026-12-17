import { describe, expect, it } from "vitest";

import { isCode128Encodable } from "./barcode";
import { fetchAll } from "./fetchAll";
import { buildLabelSheetHtml, clampInt, MAX_LABEL_COPIES, MAX_SHEET_COLUMNS, priceText, sheetRows } from "./labelSheet";

const label = { name: "Paracetamol <500> & Co", sku: "PCT-500", unitName: "strip", price: "Rp 12.000" };
const SVG = '<svg data-code="PCT-500"></svg>';

describe("A4 label sheet", () => {
  it("lays copies out in the columns picked, one barcode per label @LABEL-1", () => {
    const html = buildLabelSheetHtml(label, { columns: 4, copies: 10 }, "Label", SVG);
    expect(html).toContain("grid-template-columns: repeat(4, 1fr)");
    expect(html).toContain('data-copies="10"');
    expect(html.split('<div class="label">').length - 1).toBe(10);
    expect(html.split(SVG).length - 1).toBe(10);
    expect(html).toContain("size: A4");
    // Names are escaped, the price carries its unit.
    expect(html).toContain("Paracetamol &lt;500&gt; &amp; Co");
    expect(html).toContain("Rp 12.000 / strip");
    expect(priceText({ ...label, unitName: "" })).toBe("Rp 12.000");
    expect(sheetRows({ columns: 4, copies: 10 })).toBe(3);
    expect(sheetRows({ columns: 3, copies: 3 })).toBe(1);
  });

  it("clamps copies and columns, and prints nothing without a barcode @LABEL-1", () => {
    const html = buildLabelSheetHtml(label, { columns: 99, copies: 5000 }, "Label", SVG);
    expect(html).toContain(`repeat(${MAX_SHEET_COLUMNS}, 1fr)`);
    expect(html).toContain(`data-copies="${MAX_LABEL_COPIES}"`);
    expect(clampInt("", 1, 6)).toBe(1);
    expect(clampInt("abc", 1, 6)).toBe(1);
    expect(clampInt("0", 1, 6)).toBe(1);
    expect(clampInt("4", 1, 6)).toBe(4);
    expect(buildLabelSheetHtml(label, { columns: 3, copies: 2 }, "Label", "")).toBe("");
  });

  it("only offers a barcode for printable ASCII, like the server @LABEL-2", () => {
    expect(isCode128Encodable("PCT-500")).toBe(true);
    expect(isCode128Encodable("8992761 002")).toBe(true);
    expect(isCode128Encodable("")).toBe(false);
    expect(isCode128Encodable("OBAT-é")).toBe(false);
    expect(isCode128Encodable("A\tB")).toBe(false);
  });
});

describe("export paging", () => {
  const server = (total: number) => {
    const calls: [number, number][] = [];
    const page = async (limit: number, offset: number) => {
      calls.push([limit, offset]);
      const n = Math.max(0, Math.min(limit, total - offset));
      return { rows: Array.from({ length: n }, (_, i) => offset + i), total };
    };
    return { calls, page };
  };

  it("reads every page until the total, 1000 rows a request @EXPORT-2", async () => {
    const s = server(2500);
    const all = await fetchAll(s.page);
    expect(all.rows.length).toBe(2500);
    expect(all.rows[2499]).toBe(2499);
    expect(all.capped).toBe(false);
    expect(s.calls).toEqual([
      [1000, 0],
      [1000, 1000],
      [1000, 2000],
    ]);
  });

  it("stops at the cap and says the file is short @EXPORT-2", async () => {
    const s = server(2500);
    const all = await fetchAll(s.page, 1500);
    expect(all.rows.length).toBe(1500);
    expect(all.total).toBe(2500);
    expect(all.capped).toBe(true);
    const none = await fetchAll(server(0).page);
    expect(none).toEqual({ rows: [], total: 0, capped: false });
  });
});
