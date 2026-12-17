import { describe, expect, it } from "vitest";

import { MovementType } from "@gen/inventory_iface/v1/stock_pb";

import { disposeProblem, readQty, writeOffRequest } from "./dispose";
import { dayUnix, expiryLevel, inQuick, monthsLeft, needsAction, quickRange, quicks, type ExpiryLevel } from "./expiry";

const today = { year: 2026, month: 12, day: 15 };
const unixOf = (iso: string) => BigInt(Date.parse(`${iso}T00:00:00Z`) / 1000);
// inRange is the server's rule: from <= expiry < to, 0 = open.
const inRange = (iso: string, r: { fromUnix: bigint; toUnix: bigint }) => {
  const e = unixOf(iso);
  return (r.fromUnix === 0n || e >= r.fromUnix) && (r.toUnix === 0n || e < r.toUnix);
};

describe("expiry badge level", () => {
  it("marks expired, within a month, within three months, fine and no expiry @STOCK-12", () => {
    expect(expiryLevel("2026-12-14", false, today)).toBe("expired");
    expect(expiryLevel("2026-12-15", false, today)).toBe("month");
    expect(expiryLevel("2027-01-14", false, today)).toBe("month");
    expect(expiryLevel("2027-01-15", false, today)).toBe("soon");
    expect(expiryLevel("2027-03-15", false, today)).toBe("soon");
    expect(expiryLevel("2027-03-16", false, today)).toBe("ok");
    expect(expiryLevel("2099-12-31", true, today)).toBe("none");
    expect(expiryLevel("", false, today)).toBe("none");
    expect(monthsLeft("2027-02-20", today)).toBe(2);
    expect(monthsLeft("2026-12-20", today)).toBe(1);
  });
});

describe("batch quick chips", () => {
  it("each chip's expiry range holds exactly the lots of its level @STOCK-13", () => {
    const days = ["2025-01-01", "2026-12-14", "2026-12-15", "2027-01-14", "2027-01-15", "2027-03-15", "2027-03-16", "2030-01-01"];
    for (const q of quicks) {
      const r = quickRange(q, today);
      for (const d of days) {
        const level = expiryLevel(d, false, today);
        expect(inRange(d, r), `${q} ${d}`).toBe(inQuick(level, q));
      }
    }
    expect(quickRange("all", today)).toEqual({ fromUnix: 0n, toUnix: 0n });
    expect(quickRange("expired", today)).toEqual({ fromUnix: 0n, toUnix: BigInt(dayUnix(today)) });
  });

  it("'Perlu tindakan' is expired or within a month, nothing else @STOCK-14", () => {
    const levels: ExpiryLevel[] = ["expired", "month", "soon", "ok", "none"];
    expect(levels.filter(needsAction)).toEqual(["expired", "month"]);
    expect(inRange("2026-12-01", quickRange("action", today))).toBe(true);
    expect(inRange("2027-01-14", quickRange("action", today))).toBe(true);
    expect(inRange("2027-01-15", quickRange("action", today))).toBe(false);
  });
});

describe("dispose of a lot", () => {
  it("takes 1 up to the stock on hand and writes a negative WRITE_OFF with the kind as reason @STOCK-15", () => {
    expect(readQty("1.2a0")).toBe(120);
    expect(readQty("")).toBeNull();
    expect(disposeProblem(null, 10)).toBe("qtyRequired");
    expect(disposeProblem(0, 10)).toBe("qtyRequired");
    expect(disposeProblem(11, 10)).toBe("qtyTooMuch");
    expect(disposeProblem(10, 10)).toBeNull();
    expect(writeOffRequest("b1", 6, "Kedaluwarsa", "")).toEqual({ batchId: "b1", qty: -6, type: MovementType.WRITE_OFF, reason: "Kedaluwarsa" });
    expect(writeOffRequest("b1", 6, "Rusak", " pecah ").reason).toBe("Rusak — pecah");
  });
});
