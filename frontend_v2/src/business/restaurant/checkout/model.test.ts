import { describe, expect, it } from "vitest";

import { bpFromRate, changesOf, rateFromBp, sampleService } from "./model";

describe("Servis & pembayaran", () => {
  it("reads a percentage as basis points and back, refusing what is not 0..100 @RESTO-44", () => {
    expect(bpFromRate("")).toBe(0);
    expect(bpFromRate("5")).toBe(500);
    expect(bpFromRate("7,5")).toBe(750);
    expect(bpFromRate("7.25")).toBe(725);
    expect(bpFromRate("100")).toBe(10_000);
    expect(bpFromRate("101")).toBeNull();
    expect(bpFromRate("-1")).toBeNull();
    expect(bpFromRate("5%")).toBeNull();
    expect(bpFromRate("1,234")).toBeNull();
    expect(rateFromBp(750, "id")).toBe("7,5");
    expect(rateFromBp(750, "en")).toBe("7.5");
    expect(rateFromBp(0, "id")).toBe("");
    expect(sampleService(500)).toBe(5_000);
    expect(sampleService(0)).toBe(0);
  });

  it("counts the changed fields @RESTO-44", () => {
    const saved = { rate: "5", flow: "payFirst" as const };
    expect(changesOf(saved, { rate: "5,0", flow: "payFirst" })).toBe(0);
    expect(changesOf(saved, { rate: "10", flow: "payFirst" })).toBe(1);
    expect(changesOf(saved, { rate: "10", flow: "payLater" })).toBe(2);
  });
});
