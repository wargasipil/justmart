import { describe, expect, it } from "vitest";

import { addProduct, canEditRx, checkRx, formOf, givenOf, leftOf, lineErrors, newForm, patientErrors, quickOfStatus, requestOf, statusOfQuick, withIssued } from "./rx";

const today = { year: 2026, month: 12, day: 15 };

describe("prescription list", () => {
  it("each chip asks the server for its status; Aktif first @RX-3", () => {
    expect(statusOfQuick("active")).toBe("ACTIVE");
    expect(statusOfQuick("done")).toBe("DISPENSED");
    expect(statusOfQuick("expired")).toBe("EXPIRED");
    expect(statusOfQuick("cancelled")).toBe("VOIDED");
    expect(statusOfQuick("all")).toBe("");
    for (const q of ["active", "done", "expired", "cancelled"] as const) expect(quickOfStatus(statusOfQuick(q))).toBe(q);
  });

  it("counts the lines given in full and what is left of the rest @RX-4", () => {
    const items = [
      { productId: "a", prescribedQty: 10, dispensedQty: 10 },
      { productId: "b", prescribedQty: 20, dispensedQty: 5 },
      { productId: "c", prescribedQty: 1, dispensedQty: 0 },
    ];
    expect(givenOf(items)).toEqual({ given: 1, total: 3, share: 1 / 3 });
    expect(leftOf(items)).toEqual([
      { productId: "b", left: 15 },
      { productId: "c", left: 1 },
    ]);
    expect(givenOf([])).toEqual({ given: 0, total: 0, share: 0 });
  });
});

describe("prescription form", () => {
  const filled = addProduct({ ...newForm(today, { id: "c1", name: "Siti" }), doctor: "dr. Andi" }, { id: "p1", name: "Amoxicillin", unit: "tablet" });

  it("needs the patient, the doctor, a valid-until after the issue date and whole quantities from 1 @RX-5", () => {
    const empty = checkRx(newForm(today));
    expect(empty.customer && empty.doctor && empty.noLines).toBe(true);
    expect(patientErrors(empty)).toBe(2);
    const noQty = checkRx(filled);
    expect(noQty.lines[1]).toEqual({ qty: true });
    expect(lineErrors(noQty)).toBe(1);
    const ok = { ...filled, lines: filled.lines.map((l) => ({ ...l, qty: "15" })) };
    expect(checkRx(ok)).toEqual({ lines: {} });
    expect(checkRx({ ...ok, until: today }).until).toBe(true);
    expect(checkRx({ ...ok, lines: [...ok.lines, { key: 9, productId: "", productName: "", unit: "", qty: "2", use: "" }] }).lines[9]).toEqual({ product: true });
    // the same product is not added twice
    expect(addProduct(filled, { id: "p1", name: "Amoxicillin", unit: "tablet" }).lines).toHaveLength(1);
  });

  it("valid-until follows the issue date (90 days) until picked; a saved prescription comes back as the same form @RX-6", () => {
    const f = newForm(today);
    expect(f.until).toEqual({ year: 2027, month: 3, day: 15 });
    expect(withIssued(f, { year: 2026, month: 12, day: 1 }).until).toEqual({ year: 2027, month: 3, day: 1 });
    const picked = { ...f, until: { year: 2027, month: 1, day: 31 }, untilSet: true };
    expect(withIssued(picked, { year: 2026, month: 12, day: 1 }).until).toEqual({ year: 2027, month: 1, day: 31 });

    const form = { ...filled, fee: 15_000, allergy: "Penisilin", age: "34", lines: filled.lines.map((l) => ({ ...l, qty: "15", use: "3 × sehari" })) };
    const req = requestOf(form);
    expect(req).toMatchObject({ customerId: "c1", issuerName: "dr. Andi", issuedAt: "2026-12-15", expiresAt: "2027-03-15", biayaJasa: 15_000n, patientAge: 34, patientAllergy: "Penisilin" });
    expect(req.items).toEqual([{ productId: "p1", prescribedQty: 15, dosageInstructions: "3 × sehari", note: "" }]);
    const back = formOf({ ...req, customerName: "Siti", items: req.items }, new Map([["p1", { name: "Amoxicillin", unit: "tablet" }]]), today);
    expect(back).toMatchObject({ customerId: "c1", doctor: "dr. Andi", issued: today, untilSet: false, fee: 15_000, age: "34" });
    expect(back.lines[0]).toMatchObject({ productId: "p1", productName: "Amoxicillin", qty: "15", use: "3 × sehari" });
  });
});

describe("editing a prescription", () => {
  it("Ubah only while active and nothing given; partly given says why @RX-8", () => {
    const none = [{ productId: "a", prescribedQty: 10, dispensedQty: 0 }];
    const part = [
      { productId: "a", prescribedQty: 10, dispensedQty: 4 },
      { productId: "b", prescribedQty: 5, dispensedQty: 0 },
    ];
    expect(canEditRx({ status: "ACTIVE", items: none })).toEqual({ ok: true, given: false });
    expect(canEditRx({ status: "ACTIVE", items: part })).toEqual({ ok: false, given: true });
    expect(canEditRx({ status: "EXPIRED", items: none }).ok).toBe(false);
    expect(canEditRx({ status: "VOIDED", items: none }).ok).toBe(false);
  });
});
