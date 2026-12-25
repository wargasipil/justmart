import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { ExpirySource, ImportStockStatus } from "@gen/inventory_iface/v1/batch_pb";
import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { stockCheckRows } from "../import/check";
import { parseStock, stockTemplateRows } from "../import/parse";
import { adjustProblem, adjustReason, adjustRequest, baseQty, newBatchCost, newBatchExpired, newBatchExpiry, newBatchProblem, perBaseCost, signedQty } from "./adjust";
import { lotsToAdd } from "./count";

const t = ((key: string, o?: Record<string, unknown>) => (o ? `${key}${JSON.stringify(o)}` : key)) as unknown as TFunction;
const sheet = (headers: string[], rows: string[][]) => ({
  headers,
  rows: rows.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ""]))),
});

describe("stock import file", () => {
  it("reads quantity, pack, cost and the expiry as printed or as an Excel date @IMPORT-6", () => {
    const s = sheet(["sku", "jumlah", "satuan", "modal", "no_batch", "kedaluwarsa", "kode_pabrik"], [
      ["AQ", "48", "", "3.100", "", "", ""],
      ["MIE", "3", "dus", "2900", "L1", "0327", "MFR-1"],
      ["TEH", "4", "pak", "", "T1", "31/12/2027", ""],
      ["X", "2", "", "", "", "46477", ""],
      ["Y", "0", "", "", "", "", ""],
      ["Z", "1", "", "abc", "", "", ""],
      ["W", "1", "", "", "", "13/2027", ""],
      ["", "5", "", "", "", "", ""],
    ]);
    const p = parseStock(s, t);
    if (p.kind !== "rows") throw new Error("rows expected");
    expect(p.rows[0]).toMatchObject({ row: 2, sku: "AQ", quantity: 48, cost: 3100, expiryDate: "", error: undefined });
    expect(p.rows[1]).toMatchObject({ unit: "dus", batchNumber: "L1", expiryDate: "2027-03-31", manufacturerCode: "MFR-1" });
    expect(p.rows[2].expiryDate).toBe("2027-12-31");
    expect(p.rows[3].expiryDate).toBe("2027-03-31");
    expect(p.rows.slice(4).map((r) => r.error)).toEqual(["v2.stock.imp.errQty", "v2.stock.imp.errCost", "v2.stock.imp.errExpiry", "v2.stock.imp.errSku"]);
    expect(parseStock(sheet(["sku"], []), t)).toEqual({ kind: "missing", columns: ["quantity"] });
  });

  it("the stock template matches the shop's goods @IMPORT-6", () => {
    expect(stockTemplateRows(false).map((r) => r.sku)).toContain("MIE-GRG");
    expect(stockTemplateRows(true).map((r) => r.sku)).toContain("PCT-500");
  });

  it("Periksa: a lot that is already there is skipped, the server's words translated @IMPORT-7", () => {
    const p = parseStock(sheet(["sku", "jumlah", "no_batch"], [["A", "1", "L"], ["B", "2", "L"], ["C", "3", ""], ["D", "0", ""]]), t);
    if (p.kind !== "rows") throw new Error("rows expected");
    const sent = p.rows.filter((r) => !r.error);
    const res = {
      results: [
        { row: 0, status: ImportStockStatus.CREATED, message: "" },
        { row: 1, status: ImportStockStatus.SKIPPED_EXISTS, message: "" },
        { row: 2, status: ImportStockStatus.ERROR, message: "batch.import_unit_not_found" },
      ],
    } as never;
    const rows = stockCheckRows(p.rows, sent, res, t, () => ({}), (r) => `typed:${r.message}`);
    expect(rows.map((r) => r.status)).toEqual(["new", "error", "error", "error"]);
    expect(rows[1].reason).toBe("v2.stock.imp.errExists");
    expect(rows[2].reason).toBe("typed:batch.import_unit_not_found");
    expect(rows[3].reason).toBe("v2.stock.imp.errQty");
  });
});

describe("Koreksi stok", () => {
  it("a whole number above 0, never more than the lot holds, Lainnya needs a note @ADJUST-1", () => {
    expect(adjustProblem("add", 5, 0, "FOUND", "")).toBeNull();
    expect(adjustProblem("add", null, 0, "FOUND", "")).toEqual({ qty: "required" });
    expect(adjustProblem("remove", 4, 3, "MISCOUNT", "")).toEqual({ qty: "tooMuch" });
    expect(adjustProblem("remove", 3, 3, "MISCOUNT", "")).toBeNull();
    expect(adjustProblem("add", 1, 0, "OTHER", " ")).toEqual({ note: "required" });
    expect(signedQty("remove", 3)).toBe(-3);
    expect(signedQty("add", 3)).toBe(3);
    expect(adjustReason("Salah hitung", "  rak 2 ")).toBe("Salah hitung — rak 2");
    expect(adjustRequest("b1", -2, "x")).toEqual({ batchId: "b1", qty: -2, type: MovementType.ADJUSTMENT, reason: "x" });
  });
});

describe("Tambah batch", () => {
  const form = { productId: "p", qty: "3", unitId: "dus", factor: 24, batchNumber: "", expiry: "0327", kind: "typed" as const, receivedAt: "2026-12-16", cost: 0 };
  it("needs a product, a quantity and an expiry unless the goods do not expire @ADDBATCH-1", () => {
    expect(newBatchProblem(form)).toBeNull();
    expect(newBatchProblem({ ...form, productId: "", qty: "0", expiry: "" })).toEqual({ product: true, qty: true, expiry: "required" });
    expect(newBatchProblem({ ...form, expiry: "99/99" })).toEqual({ expiry: "format" });
    expect(newBatchProblem({ ...form, expiry: "", kind: "none" })).toBeNull();
    expect(baseQty(form)).toBe(72);
  });
  it("an expiry already past: a pharmacy refuses it, a shop is only warned, today is fine @ADDBATCH-8", () => {
    const today = "2026-12-25";
    const past = { ...form, expiry: "24/12/2026" };
    expect(newBatchExpired(past, today)).toBe(true);
    expect(newBatchExpired({ ...form, expiry: "25/12/2026" }, today)).toBe(false);
    expect(newBatchExpired({ ...past, kind: "none" }, today)).toBe(false);
    expect(newBatchProblem(past, { today, pharmacy: true })).toEqual({ expiry: "past" });
    expect(newBatchProblem(past, { today, pharmacy: false })).toBeNull();
    expect(newBatchProblem({ ...form, expiry: "25/12/2026" }, { today, pharmacy: true })).toBeNull();
  });
  it("an untouched default stays DEFAULT, a typed date ENTERED, no expiry NONE @ADDBATCH-1", () => {
    expect(newBatchExpiry(form)).toEqual({ expiryDate: "2027-03-31", expirySource: ExpirySource.ENTERED });
    expect(newBatchExpiry({ expiry: "31/03/2027", kind: "default" })).toEqual({ expiryDate: "2027-03-31", expirySource: ExpirySource.DEFAULT });
    expect(newBatchExpiry({ expiry: "", kind: "none" })).toEqual({ expiryDate: "", expirySource: ExpirySource.NONE });
  });
  it("the cost follows the chosen unit and is sent exactly as typed @ADDBATCH-4", () => {
    // 2 box of 30 at Rp 65.000 per box: 60 base units, the box price as typed
    // (the server keeps it on the lot), Rp 2.167 per base shown as the hint.
    const box = { ...form, qty: "2", unitId: "box", factor: 30, cost: 65_000 };
    expect(baseQty(box)).toBe(60);
    expect(newBatchCost(box)).toEqual({ costPrice: 0, packCostPrice: 65_000, productUnitId: "box" });
    expect(perBaseCost(box)).toBe(2_167);
    // Half-up per base, the server's NetUnitCost: 1.000 / 3 = 333, 2.000 / 3 = 667.
    expect(perBaseCost({ factor: 3, cost: 1_000 })).toBe(333);
    expect(perBaseCost({ factor: 3, cost: 2_000 })).toBe(667);
    // The base unit (or a single-unit product): the price is the cost per base.
    const base = { ...form, qty: "7", unitId: "", factor: 1, cost: 2_500 };
    expect(newBatchCost(base)).toEqual({ costPrice: 2_500, packCostPrice: 0, productUnitId: "" });
    expect(perBaseCost(base)).toBe(2_500);
    expect(baseQty(base)).toBe(7);
  });
});

describe("opname: Tambah batch", () => {
  it("a lot already on the sheet is shown but marked @OPNAME-14", () => {
    expect(lotsToAdd([{ id: "a" }, { id: "b" }], [{ batchId: "b" }])).toEqual([
      { b: { id: "a" }, inSheet: false },
      { b: { id: "b" }, inSheet: true },
    ]);
  });
});
