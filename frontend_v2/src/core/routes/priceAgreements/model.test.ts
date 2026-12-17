import { describe, expect, it } from "vitest";

import { PriceAgreementValidity } from "@gen/inventory_iface/v1/price_agreement_pb";

import {
  type AgreementLike,
  chipRequest,
  chipsOf,
  daysLeft,
  diffText,
  inChip,
  overBy,
  pageOf,
  periodOf,
  statusOf,
  supplierGroups,
} from "./model";

const TODAY = "2026-12-15";
const agr = (patch: Partial<AgreementLike> = {}): AgreementLike => ({
  supplierId: "s1",
  validFrom: "2026-01-01",
  validUntil: "2027-06-30",
  active: true,
  price: 78_000n,
  lastPurchasePrice: 0n,
  ...patch,
});

describe("statusOf", () => {
  it("classifies in force, upcoming, expired and archived; empty dates are open-ended @AGREE-10", () => {
    expect(statusOf(agr(), TODAY)).toBe("active");
    expect(statusOf(agr({ validFrom: "2026-12-16" }), TODAY)).toBe("upcoming");
    expect(statusOf(agr({ validFrom: "2026-12-15" }), TODAY)).toBe("active");
    expect(statusOf(agr({ validUntil: "2026-12-14" }), TODAY)).toBe("expired");
    expect(statusOf(agr({ validFrom: "", validUntil: "" }), TODAY)).toBe("active");
    expect(statusOf(agr({ active: false }), TODAY)).toBe("archived");
    expect(statusOf(agr({ active: false, validUntil: "2020-01-01" }), TODAY)).toBe("archived");
  });

  it("is Segera habis up to 30 days before the end, never without an end date @AGREE-11", () => {
    expect(statusOf(agr({ validUntil: "2026-12-15" }), TODAY)).toBe("ending"); // ends today
    expect(statusOf(agr({ validUntil: "2027-01-14" }), TODAY)).toBe("ending"); // 30 days left
    expect(statusOf(agr({ validUntil: "2027-01-15" }), TODAY)).toBe("active"); // 31 days left
    expect(statusOf(agr({ validUntil: "" }), TODAY)).toBe("active");
    expect(statusOf(agr({ validFrom: "2027-01-01", validUntil: "2027-01-02" }), TODAY)).toBe("upcoming");
    expect(daysLeft(agr({ validUntil: "2027-01-14" }), TODAY)).toBe(30);
    expect(daysLeft(agr({ validUntil: "" }), TODAY)).toBeNull();
  });
});

describe("chips", () => {
  it("map the date chips to the server filter and the rest to a client rule @AGREE-12", () => {
    expect(chipsOf(false)).toEqual(["current", "ending", "upcoming", "expired"]);
    expect(chipsOf(true)).toContain("archived");
    expect(chipRequest("current")).toEqual({ validity: PriceAgreementValidity.CURRENT, includeInactive: false, client: false });
    expect(chipRequest("upcoming").validity).toBe(PriceAgreementValidity.UPCOMING);
    expect(chipRequest("expired").validity).toBe(PriceAgreementValidity.EXPIRED);
    expect(chipRequest("ending")).toEqual({ validity: PriceAgreementValidity.CURRENT, includeInactive: false, client: true });
    expect(chipRequest("archived")).toEqual({ validity: PriceAgreementValidity.UNSPECIFIED, includeInactive: true, client: true });

    const ending = agr({ validUntil: "2026-12-31" });
    expect(inChip(ending, "ending", TODAY)).toBe(true);
    expect(inChip(ending, "current", TODAY)).toBe(true); // Sedang berlaku holds ending ones too
    expect(inChip(agr(), "ending", TODAY)).toBe(false);
    expect(inChip(agr({ active: false }), "archived", TODAY)).toBe(true);
    expect(inChip(agr(), "archived", TODAY)).toBe(false);
    expect(pageOf([1, 2, 3, 4, 5], 1, 2)).toEqual([3, 4]);
  });
});

describe("last purchase line", () => {
  it("shows how much the last purchase cost above the agreed price @AGREE-13", () => {
    expect(overBy(agr({ lastPurchasePrice: 81_000n }))).toBe(3_000n);
    expect(overBy(agr({ lastPurchasePrice: 78_000n }))).toBe(0n);
    expect(overBy(agr({ lastPurchasePrice: 70_000n }))).toBe(0n);
    expect(overBy(agr({ lastPurchasePrice: 0n }))).toBe(0n); // never bought
    expect(diffText(3_000n)).toBe("+3.000");
    expect(diffText(-1_500n)).toBe("-1.500");
    expect(diffText(1_234_567n)).toBe("+1.234.567");
    expect(diffText(0n)).toBe("0");
  });
});

describe("supplierGroups", () => {
  it("groups a page by supplier, ordered by name, with counts @AGREE-14", () => {
    const names: Record<string, string> = { s1: "Sumber Jaya Farma", s2: "Medika Abadi" };
    const rows = [{ supplierId: "s1" }, { supplierId: "s2" }, { supplierId: "s1" }, { supplierId: "s9" }];
    expect(supplierGroups(rows, (id) => names[id])).toEqual([
      { id: "s2", count: 1 },
      { id: "s1", count: 2 },
      { id: "s9", count: 1 },
    ]);
    expect(supplierGroups([], () => undefined)).toEqual([]);
  });
});

describe("periodOf", () => {
  it("words both days, only a start, only an end or none (tanpa batas) @AGREE-15", () => {
    expect(periodOf(agr())).toEqual({ kind: "range", from: "2026-01-01", until: "2027-06-30" });
    expect(periodOf(agr({ validUntil: "" }))).toEqual({ kind: "from", from: "2026-01-01" });
    expect(periodOf(agr({ validFrom: "" }))).toEqual({ kind: "until", until: "2027-06-30" });
    expect(periodOf(agr({ validFrom: "", validUntil: "" }))).toEqual({ kind: "open" });
  });
});
