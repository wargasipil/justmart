import { create } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";

import { ProductSchema, ProductUnitSchema, type Product } from "@gen/inventory_iface/v1/product_pb";

import { qrModules, qrSvgMarkup } from "../../lib/qr";
import { buildLabelsSheetHtml, MAX_LABELS_PER_JOB } from "../../lib/labelSheet";
import { LABEL_PREFS_KEY, readLabelPrefs, saveLabelPrefs } from "../../lib/labelPrefs";
import { baseLabelUnit, bulkLines, lineCopies, overCap, requestItems, sheetCells, totalLabels } from "./model/bulkLabels";
import { applyTableSelection, refreshPicked, selectionKeys, type Picked } from "./model/selection";

const key = (p: Product) => p.id;
const prod = (id: string, sku: string, name: string, units: { name: string; factor: bigint; price: bigint; isBase?: boolean }[] = []) =>
  create(ProductSchema, {
    id,
    sku,
    name,
    unit: units[0]?.name ?? "pcs",
    unitPrice: units[0]?.price ?? 1000n,
    units: units.map((u, i) =>
      create(ProductUnitSchema, { id: `${id}-u${i}`, name: u.name, factor: u.factor, sellPrice: u.price, isBase: !!u.isBase, active: true, sellable: true }),
    ),
  });
const page1 = [prod("a", "A-1", "Alpha"), prod("b", "B-1", "Bravo"), prod("c", "C-1", "Charlie")];
const page2 = [prod("d", "D-1", "Delta"), prod("e", "E-1", "Echo")];

describe("products list selection", () => {
  it("keeps picks from other pages, searches and filters when this page changes @LABEL-9", () => {
    let sel: Picked<Product> = new Map();
    // page 1: pick Alpha and Charlie
    sel = applyTableSelection(sel, page1, key, ["a", "c"]);
    expect(selectionKeys(sel)).toEqual(["a", "c"]);
    // page 2 (or a search / filter showing other rows): the table is given all
    // keys, "prunes" the ones it cannot see and reports only its page's picks
    const pruned = applyTableSelection(sel, page2, key, []);
    expect(pruned).toBe(sel); // nothing on this page changed: same object, no re-render
    sel = applyTableSelection(sel, page2, key, ["d"]);
    expect(selectionKeys(sel)).toEqual(["a", "c", "d"]);
    // back on page 1, untick Alpha: Delta (page 2) stays
    sel = applyTableSelection(sel, page1, key, ["c"]);
    expect(selectionKeys(sel)).toEqual(["c", "d"]);
    // select all on page 2 then none on it
    sel = applyTableSelection(sel, page2, key, ["d", "e"]);
    expect(selectionKeys(sel).sort()).toEqual(["c", "d", "e"]);
    sel = applyTableSelection(sel, page2, key, []);
    expect(selectionKeys(sel)).toEqual(["c"]);
    expect([...sel.values()][0].name).toBe("Charlie"); // the product itself is kept
  });

  it("swaps in fresher rows for picked products @LABEL-9", () => {
    let sel: Picked<Product> = applyTableSelection(new Map(), page1, key, ["b"]);
    const fresh = [page1[0], prod("b", "B-1", "Bravo baru"), page1[2]];
    sel = refreshPicked(sel, fresh, key);
    expect(sel.get("b")?.name).toBe("Bravo baru");
    expect(refreshPicked(sel, fresh, key)).toBe(sel);
  });
});

describe("bulk labels", () => {
  const tablets = prod("t", "PCT-500", "Paracetamol", [
    { name: "tablet", factor: 1n, price: 500n, isBase: true },
    { name: "strip", factor: 10n, price: 4500n },
  ]);
  const plain = prod("p", "AQ-600", "Aqua 600ml");
  const accent = prod("x", "OBAT-é", "Obat aksen");

  it("prints the base unit by default, one number for all, overridable per product, capped @LABEL-10", () => {
    const lines = bulkLines([tablets, plain, accent]);
    expect(lines[0].unitId).toBe(baseLabelUnit(tablets));
    expect(lines[0].unitId).toBe("t-u0");
    expect(totalLabels(lines, "2")).toBe(4); // the accented SKU cannot print: left out
    lines[1] = { ...lines[1], copies: "5" };
    lines[0] = { ...lines[0], unitId: "t-u1" };
    expect(lineCopies(lines[1], "2")).toBe(5);
    expect(totalLabels(lines, "2")).toBe(7);
    expect(requestItems(lines, "2")).toEqual([
      { productId: "t", productUnitId: "t-u1", copies: 2 },
      { productId: "p", productUnitId: "", copies: 5 },
    ]);
    expect(overCap(lines, "2")).toBe(false);
    expect(overCap(lines, String(MAX_LABELS_PER_JOB))).toBe(true);
  });

  it("lays mixed products out on one A4 sheet, barcode or QR, with the right counts @LABEL-10", () => {
    const lines = bulkLines([tablets, plain]);
    lines[0] = { ...lines[0], unitId: "t-u1", copies: "3" };
    const money = (n: bigint) => `Rp ${n}`;
    for (const mode of ["barcode", "qr"] as const) {
      const code = (sku: string) => (mode === "qr" ? qrSvgMarkup(sku) : `<svg data-code="${sku}"></svg>`);
      const html = buildLabelsSheetHtml(sheetCells(lines, "2", money, code), { columns: 4, mode }, "Label");
      expect(html.split('<div class="label">').length - 1).toBe(5);
      expect(html).toContain('data-copies="5"');
      expect(html).toContain(`data-mode="${mode}"`);
      expect(html.split("Paracetamol").length - 1).toBe(3);
      expect(html.split("Rp 4500 / strip").length - 1).toBe(3);
      expect(html.split("Aqua 600ml").length - 1).toBe(2);
      expect(html.split("<svg").length - 1).toBe(5);
      if (mode === "qr") {
        // the SKU printed under each QR; the QR carries the SKU itself
        expect(html.split('<div class="sku">PCT-500</div>').length - 1).toBe(3);
        expect(html).toContain(`data-qr="${qrModules("PCT-500").length}"`);
      } else {
        expect(html).not.toContain('class="sku"');
      }
    }
    // over the cap: no sheet at all (refused, not trimmed)
    const big = buildLabelsSheetHtml(sheetCells(lines, "300", money, () => "<svg></svg>"), { columns: 4 }, "Label");
    expect(big === "").toBe(true);
  });
});

describe("label QR and preferences", () => {
  it("draws exactly the library's QR modules, black on white @LABEL-10", () => {
    const grid = qrModules("PCT-500");
    const svg = qrSvgMarkup("PCT-500", { module: 2, margin: 4 });
    const black = grid.flat().filter(Boolean).length;
    expect(svg.split("h2v2h-2z").length - 1).toBe(black);
    expect(svg).toContain(`width="${(grid.length + 8) * 2}"`);
    expect(qrSvgMarkup("")).toBe("");
  });

  it("remembers the last code and destination per browser @LABEL-15", () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(readLabelPrefs(s)).toEqual({ mode: "barcode", destination: "thermal" });
    saveLabelPrefs({ mode: "qr", destination: "sheet" }, s);
    expect(LABEL_PREFS_KEY.startsWith("justmart_v2_")).toBe(true);
    expect(readLabelPrefs(s)).toEqual({ mode: "qr", destination: "sheet" });
    store.set(LABEL_PREFS_KEY, "{broken");
    expect(readLabelPrefs(s)).toEqual({ mode: "barcode", destination: "thermal" });
  });
});
