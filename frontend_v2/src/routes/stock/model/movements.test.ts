import { describe, expect, it } from "vitest";

import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { dayKey, filterType, isToday, kindFilters, kindOf, periodRange, qtyColor, signedText } from "./movements";

const mv = (type: MovementType, qty = -1, reason = "", transferId = "") => ({ type, qty, reason, transferId });

describe("movement kinds", () => {
  it("names every movement type, an opname adjustment and an old unspecified transfer @STOCK-16", () => {
    expect(kindOf(mv(MovementType.SALE))).toBe("sale");
    expect(kindOf(mv(MovementType.PURCHASE, 5))).toBe("receipt");
    expect(kindOf(mv(MovementType.TRANSFER_IN, 4))).toBe("moveIn");
    expect(kindOf(mv(MovementType.TRANSFER_OUT, -4))).toBe("moveOut");
    expect(kindOf(mv(MovementType.ADJUSTMENT, -2, "Stocktake: Opname Desember"))).toBe("count");
    expect(kindOf(mv(MovementType.ADJUSTMENT, 2, "recount"))).toBe("adjustment");
    expect(kindOf(mv(MovementType.RETURN, 1))).toBe("return");
    expect(kindOf(mv(MovementType.PURCHASE_RETURN, -1))).toBe("purchaseReturn");
    expect(kindOf(mv(MovementType.WRITE_OFF, -3))).toBe("writeOff");
    expect(kindOf(mv(MovementType.UNSPECIFIED, -4, "", "t1"))).toBe("moveOut");
    expect(kindOf(mv(MovementType.UNSPECIFIED, 4, "", "t1"))).toBe("moveIn");
    expect(kindOf(mv(MovementType.UNSPECIFIED, 4))).toBe("other");
  });

  it("shows stock in as green +n and stock out as red −n @STOCK-17", () => {
    const n = (v: number) => v.toLocaleString("id-ID");
    expect(signedText(1200, n)).toBe("+1.200");
    expect(signedText(-3, n)).toBe("−3");
    expect(qtyColor(5)).toBe("green.fg");
    expect(qtyColor(-5)).toBe("red.fg");
  });

  it("sends the type filter as the server's movement type, none for all @STOCK-18", () => {
    expect(filterType(null)).toBe(MovementType.UNSPECIFIED);
    expect(filterType("moveIn")).toBe(MovementType.TRANSFER_IN);
    expect(filterType("moveOut")).toBe(MovementType.TRANSFER_OUT);
    expect(filterType("adjustment")).toBe(MovementType.ADJUSTMENT);
    expect(filterType("purchaseReturn")).toBe(MovementType.PURCHASE_RETURN);
    expect(new Set(kindFilters.map(filterType)).size).toBe(kindFilters.length);
  });
});

describe("movement period and days", () => {
  it("turns a period into local-day created_at bounds, the end exclusive @STOCK-19", () => {
    const now = new Date(2026, 11, 15, 14, 30);
    const day = (y: number, m: number, d: number) => BigInt(new Date(y, m - 1, d).getTime() / 1000);
    expect(periodRange("today", now)).toEqual({ fromUnix: day(2026, 12, 15), toUnix: day(2026, 12, 16) });
    expect(periodRange("week", now)).toEqual({ fromUnix: day(2026, 12, 9), toUnix: day(2026, 12, 16) });
    expect(periodRange("month", now)).toEqual({ fromUnix: day(2026, 11, 16), toUnix: day(2026, 12, 16) });
    expect(periodRange("all", now)).toEqual({ fromUnix: 0n, toUnix: 0n });
  });

  it("groups phone cards by the local day and knows today @STOCK-20", () => {
    const at = (h: number, d = 15) => new Date(2026, 11, d, h, 5).getTime() / 1000;
    expect(dayKey(at(0))).toBe("2026-12-15");
    expect(dayKey(at(23))).toBe("2026-12-15");
    expect(dayKey(BigInt(at(23, 14)))).toBe("2026-12-14");
    expect(isToday("2026-12-15", new Date(2026, 11, 15, 9))).toBe(true);
    expect(isToday("2026-12-14", new Date(2026, 11, 15, 9))).toBe(false);
  });
});
