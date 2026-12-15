import { describe, expect, it } from "vitest";

import { type AssetForm, checkAsset, checkDispose, disposalResult, monthlyPreview, PAID_BY_OWNER } from "./form";

const form = (patch: Partial<AssetForm> = {}): AssetForm => ({
  name: "Kulkas obat",
  category: "Peralatan",
  day: "2026-03-10",
  cost: 6_000_000,
  life: 48,
  residual: 600_000,
  account: "a1",
  note: "",
  ...patch,
});

describe("checkAsset", () => {
  it("accepts a complete asset, paid from an account or by the owner @RPT-24", () => {
    expect(checkAsset(form())).toEqual({});
    expect(checkAsset(form({ account: PAID_BY_OWNER, residual: null }))).toEqual({});
  });

  it("refuses a residual value at or above the cost @RPT-24", () => {
    expect(checkAsset(form({ residual: 6_000_000 })).residual).toEqual({ key: "residualTooHigh" });
    expect(checkAsset(form({ residual: 7_000_000 })).residual).toEqual({ key: "residualTooHigh" });
    expect(checkAsset(form({ residual: -1 })).residual).toEqual({ key: "residualNegative" });
  });

  it("refuses a useful life of 0 months or less @RPT-24", () => {
    expect(checkAsset(form({ life: 0 })).life).toEqual({ key: "lifeInvalid" });
    expect(checkAsset(form({ life: -12 })).life).toEqual({ key: "lifeInvalid" });
    expect(checkAsset(form({ life: null })).life).toEqual({ key: "lifeInvalid" });
    expect(checkAsset(form({ life: 1.5 })).life).toEqual({ key: "lifeInvalid" });
  });

  it("refuses a missing name @RPT-24", () => {
    expect(checkAsset(form({ name: "  " })).name).toEqual({ key: "nameRequired" });
  });

  it("asks for the day, the cost and where the money came from on a new asset only", () => {
    const empty = form({ day: null, cost: null, account: null });
    expect(checkAsset(empty)).toEqual({ day: { key: "dayRequired" }, cost: { key: "costRequired" }, account: { key: "accountRequired" } });
    expect(checkAsset(empty, true)).toEqual({});
  });
});

describe("monthlyPreview", () => {
  it("is floor((cost − residual) / life) @RPT-24", () => {
    expect(monthlyPreview(6_000_000, 600_000, 48)).toBe(112_500);
    expect(monthlyPreview(1_000_000, 0, 36)).toBe(27_777);
    expect(monthlyPreview(1_000_000, null, 7)).toBe(142_857);
  });

  it("is empty while it cannot be worked out", () => {
    expect(monthlyPreview(null, 0, 12)).toBeNull();
    expect(monthlyPreview(1_000_000, 0, 0)).toBeNull();
    expect(monthlyPreview(1_000_000, 1_000_000, 12)).toBeNull();
  });
});

describe("checkDispose", () => {
  it("needs an account only when money came in", () => {
    expect(checkDispose({ day: "2026-12-01", amount: 0, account: null, note: "" }, "2026-03-10")).toEqual({});
    expect(checkDispose({ day: "2026-12-01", amount: 500_000, account: null, note: "" }, "2026-03-10")).toEqual({ account: { key: "accountRequired" } });
    expect(checkDispose({ day: "2026-01-01", amount: null, account: null, note: "" }, "2026-03-10")).toEqual({ day: { key: "beforePurchase" } });
    expect(disposalResult(500_000, 800_000)).toBe(-300_000);
  });
});
