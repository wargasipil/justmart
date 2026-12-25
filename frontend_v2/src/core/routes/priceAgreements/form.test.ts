import { describe, expect, it } from "vitest";

import {
  addLine,
  type AgrForm,
  badDates,
  buyUnits,
  checkEdit,
  checkForm,
  conflictOf,
  overlaps,
  conflictsOnly,
  hasErrors,
  lastBuyOf,
  newForm,
  requestOf,
  serverTarget,
  setLine,
  type UnitOption,
} from "./form";

const box: UnitOption = { id: "u-box", name: "box", factor: 10n };
const strip: UnitOption = { id: "u-strip", name: "strip", factor: 1n };
const amox = { id: "p1", name: "Amoxicillin 500 mg", sku: "AMX-500", units: [box, strip] };
const pct = { id: "p2", name: "Paracetamol 500 mg", sku: "PCT-500", units: [box] };

const filled = (): AgrForm => {
  let f = newForm("s1", "2026-12-15");
  f = addLine(f, amox);
  f = addLine(f, pct);
  f = setLine(f, 1, { price: 78_000 });
  return setLine(f, 2, { price: 42_000 });
};

describe("lines", () => {
  it("offers the purchase units and adds a product in a unit the form does not have yet @AGREE-16", () => {
    const units = [
      { id: "a", name: "pcs", factor: 1n, active: true, purchasable: false, sortOrder: 0 },
      { id: "b", name: "box", factor: 12n, active: true, purchasable: true, sortOrder: 1 },
      { id: "c", name: "dus", factor: 120n, active: false, purchasable: true, sortOrder: 2 },
    ];
    expect(buyUnits(units).map((u) => u.id)).toEqual(["b"]);
    expect(buyUnits(units.map((u) => ({ ...u, purchasable: false }))).map((u) => u.id)).toEqual(["a", "b"]);

    let f = addLine(newForm("s1", ""), amox);
    f = addLine(f, amox);
    expect(f.lines.map((l) => l.unitId)).toEqual(["u-box", "u-strip"]);
    f = addLine(f, amox); // every unit taken: the first again, and the check shows the double
    expect(f.lines[2]?.unitId).toBe("u-box");
    expect(conflictOf(f, 2, [])).toEqual({ kind: "line", n: 1 });
    expect(conflictOf(f, 0, [])).toBeUndefined();
    expect(conflictOf(f, 1, [])).toBeUndefined();
  });

  it("blocks a product + unit the supplier already has an active agreement for @AGREE-17", () => {
    const f = filled();
    const existing = [{ productId: "p1", productUnitId: "u-box", validFrom: "2026-01-01", validUntil: "" }];
    expect(conflictOf(f, 0, existing)).toEqual({ kind: "agreement", validFrom: "2026-01-01", validUntil: "" });
    expect(conflictOf(f, 1, existing)).toBeUndefined();
    expect(conflictsOnly(checkForm(f, existing))).toEqual({ lines: { 1: { conflict: { kind: "agreement", validFrom: "2026-01-01", validUntil: "" } } } });
  });

  it("lets next year's price in when the dates do not overlap @AGREE-28", () => {
    const thisYear = [{ productId: "p1", productUnitId: "u-box", validFrom: "2026-01-01", validUntil: "2026-12-31" }];
    const next = { ...filled(), from: "2027-01-01", until: "" };
    expect(conflictOf(next, 0, thisYear)).toBeUndefined();
    // The last day of this year's agreement overlaps.
    expect(conflictOf({ ...next, from: "2026-12-31" }, 0, thisYear)?.kind).toBe("agreement");
    // An earlier range that ends before this one starts is fine too.
    expect(conflictOf({ ...next, from: "2025-01-01", until: "2025-12-31" }, 0, thisYear)).toBeUndefined();
    expect(overlaps("", "", "2026-01-01", "2026-12-31")).toBe(true);
    expect(overlaps("2027-01-01", "", "", "2026-12-31")).toBe(false);
  });
});

describe("checkForm", () => {
  it("needs a supplier and at least one line @AGREE-18", () => {
    expect(hasErrors(checkForm(filled(), []))).toBe(false);
    const e = checkForm({ ...newForm("", "2026-12-15") }, []);
    expect(e.supplier).toBe(true);
    expect(e.noLines).toBe(true);
  });

  it("accepts an end on or after the start, refuses one before it @AGREE-19", () => {
    expect(badDates("2026-12-15", "2026-12-15")).toBe(false);
    expect(badDates("2026-12-15", "2026-12-14")).toBe(true);
    expect(badDates("", "2026-12-14")).toBe(false);
    expect(badDates("2026-12-15", "")).toBe(false);
    expect(checkForm({ ...filled(), until: "2026-12-01" }, []).until).toBe(true);
    expect(checkForm({ ...filled(), until: "2027-12-31" }, []).until).toBeUndefined();
  });

  it("needs a price above zero on every line @AGREE-20", () => {
    expect(checkForm(setLine(filled(), 1, { price: null }), []).lines[1]).toEqual({ price: true });
    expect(checkForm(setLine(filled(), 1, { price: 0 }), []).lines[1]).toEqual({ price: true });
    expect(checkForm(setLine(filled(), 2, { unitId: "" }), []).lines[2]).toEqual({ unit: true });
    expect(checkEdit({ price: 0, from: "", until: "", note: "" })).toEqual({ price: true });
    expect(checkEdit({ price: 5, from: "2026-12-15", until: "2026-12-01", note: "" })).toEqual({ until: true });
    expect(checkEdit({ price: 5, from: "", until: "", note: "" })).toEqual({});
  });
});

describe("saving", () => {
  it("sends one supplier with a line per product and unit, the form's dates on each @AGREE-21", () => {
    const f = { ...filled(), until: "2027-12-31" };
    expect(requestOf(f)).toEqual({
      supplierId: "s1",
      items: [
        { productId: "p1", productUnitId: "u-box", price: 78_000n, validFrom: "2026-12-15", validUntil: "2027-12-31", note: "" },
        { productId: "p2", productUnitId: "u-box", price: 42_000n, validFrom: "2026-12-15", validUntil: "2027-12-31", note: "" },
      ],
    });
  });

  it("puts a refused save on the supplier, the dates or the lines @AGREE-22", () => {
    expect(serverTarget("supplierId")).toBe("supplier");
    expect(serverTarget("validUntil")).toBe("until");
    expect(serverTarget("productUnitId")).toBe("lines"); // price_agreement.exists
    expect(serverTarget("productId")).toBe("lines");
    expect(serverTarget("price")).toBe("lines");
    expect(serverTarget(undefined)).toBe("toast");
  });

  it("hints the last price paid in the line's unit @AGREE-23", () => {
    expect(lastBuyOf(950n, 12n)).toBe(11_400n);
    expect(lastBuyOf(950n, 1n)).toBe(950n);
    expect(lastBuyOf(0n, 12n)).toBeNull();
    expect(lastBuyOf(undefined, 12n)).toBeNull();
  });
});
