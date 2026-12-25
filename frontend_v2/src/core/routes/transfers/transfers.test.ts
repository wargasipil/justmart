import { describe, expect, it } from "vitest";

import { allocateFefo, heldBack, type Lot, movable, todayIso, usableLots } from "./fefo";
import {
  addLine,
  buildRequest,
  changeFrom,
  checkTransfer,
  emptyDraft,
  hasErrors,
  readQty,
  sideChoices,
  stepQty,
  swap,
  type TransferDraft,
} from "./form";
import { lastDays, periodWindow } from "./period";

const today = "2026-12-15";
const lot = (id: string, expiry: string, qty: number, batchNumber = id.toUpperCase()): Lot => ({ id, batchNumber, expiry, qty });

const lots: Lot[] = [
  lot("late", "2027-06-30", 40),
  lot("early", "2027-01-31", 10),
  lot("mid", "2027-03-31", 25),
  lot("expired", "2026-12-01", 7),
  lot("empty", "2026-12-20", 0),
];

describe("FEFO allocation", () => {
  it("takes the lot that expires first, first @TRANSFER-1", () => {
    expect(allocateFefo(lots, 8, today)).toEqual({ picks: [{ lotId: "early", batchNumber: "EARLY", expiry: "2027-01-31", qty: 8 }], short: 0 });
    expect(usableLots(lots, today).map((l) => l.id)).toEqual(["early", "mid", "late"]);
  });

  it("splits a quantity across lots in expiry order; same day goes by batch number @TRANSFER-2", () => {
    const { picks, short } = allocateFefo(lots, 50, today);
    expect(short).toBe(0);
    expect(picks.map((p) => [p.lotId, p.qty])).toEqual([
      ["early", 10],
      ["mid", 25],
      ["late", 15],
    ]);
    const twins = [lot("b", "2027-01-01", 5, "B-2"), lot("a", "2027-01-01", 5, "B-1")];
    expect(allocateFefo(twins, 6, today).picks.map((p) => p.batchNumber)).toEqual(["B-1", "B-2"]);
  });

  it("never covers more than the lots hold: the rest is short @TRANSFER-3", () => {
    const { picks, short } = allocateFefo(lots, 100, today);
    expect(picks.reduce((s, p) => s + p.qty, 0)).toBe(75);
    expect(short).toBe(25);
  });

  it("never moves an expired lot; a lot expiring today still moves; no-expiry goods go last @TRANSFER-4", () => {
    expect(movable(lots, today)).toBe(75);
    expect(heldBack(lots, today)).toBe(7);
    expect(allocateFefo(lots, 75, today).picks.some((p) => p.lotId === "expired")).toBe(false);
    const edge = [lot("never", "2099-12-31", 5), lot("today", today, 3)];
    expect(allocateFefo(edge, 4, today).picks.map((p) => [p.lotId, p.qty])).toEqual([
      ["today", 3],
      ["never", 1],
    ]);
    expect(todayIso(new Date(2026, 11, 5))).toBe("2026-12-05");
  });
});

const lotsOf = (id: string) => (id === "p1" ? lots : id === "p2" ? [lot("x", "2026-01-01", 9)] : undefined);
const draft = (patch: Partial<TransferDraft>): TransferDraft => ({
  from: "a",
  to: "b",
  note: "",
  lines: [{ productId: "p1", name: "Paracetamol", sku: "P1", unit: "strip", qty: 5 }],
  ...patch,
});

describe("transfer form checks", () => {
  it("wants both warehouses and refuses Dari == Ke @TRANSFER-5", () => {
    expect(checkTransfer(draft({}), lotsOf, today)).toEqual({});
    expect(checkTransfer(draft({ from: null, to: null }), lotsOf, today)).toMatchObject({ from: { key: "fromRequired" }, to: { key: "toRequired" } });
    expect(checkTransfer(draft({ to: "a" }), lotsOf, today).to).toEqual({ key: "same" });
    expect(changeFrom(draft({}), "b").to).toBeNull();
    expect(swap(draft({}))).toMatchObject({ from: "b", to: "a" });
    expect(emptyDraft("a", "a")).toMatchObject({ from: "a", to: null });
  });

  it("wants at least one line, each a whole number from 1 @TRANSFER-6", () => {
    expect(checkTransfer(draft({ lines: [] }), lotsOf, today).lines).toEqual({ key: "noLines" });
    const zero = draft({ lines: [{ productId: "p1", name: "", sku: "", unit: "", qty: 0 }] });
    expect(checkTransfer(zero, lotsOf, today).line).toEqual({ p1: { key: "qty" } });
    expect(readQty("1.2a0")).toBe(120);
    expect(readQty("")).toBeNull();
    expect(addLine(draft({ lines: [] }), { productId: "p9", name: "N", sku: "S", unit: "u" }).lines[0]!.qty).toBe(1);
  });

  it("refuses more than the source can move, and a product with only expired stock @TRANSFER-7", () => {
    const over = draft({ lines: [{ productId: "p1", name: "", sku: "", unit: "", qty: 76 }] });
    expect(checkTransfer(over, lotsOf, today).line).toEqual({ p1: { key: "over", vars: { n: 75 } } });
    const dead = draft({ lines: [{ productId: "p2", name: "", sku: "", unit: "", qty: 1 }] });
    expect(checkTransfer(dead, lotsOf, today).line).toEqual({ p2: { key: "none" } });
    const loading = draft({ lines: [{ productId: "p3", name: "", sku: "", unit: "", qty: 1 }] });
    expect(hasErrors(checkTransfer(loading, lotsOf, today))).toBe(true);
    expect(stepQty(75, 1, 75)).toBe(75);
    expect(stepQty(1, -1, 75)).toBe(1);
    expect(stepQty(null, 1)).toBe(1);
  });

  it("becomes CreateTransfer lines of (batch, qty) picked FEFO @TRANSFER-8", () => {
    const req = buildRequest(draft({ note: "  rak depan ", lines: [{ productId: "p1", name: "", sku: "", unit: "", qty: 12 }] }), lotsOf, today);
    expect(req).toEqual({
      fromWarehouseId: "a",
      toWarehouseId: "b",
      note: "rak depan",
      lines: [
        { batchId: "early", qty: 10 },
        { batchId: "mid", qty: 2 },
      ],
    });
    expect(() => buildRequest(draft({ lines: [{ productId: "p1", name: "", sku: "", unit: "", qty: 999 }] }), lotsOf, today)).toThrow();
  });
});

describe("transfer list period", () => {
  it("a day range is [start midnight, day after end) in shop-local time; none is unbounded @TRANSFER-9", () => {
    const w = periodWindow({ start: "2026-12-01", end: "2026-12-15" });
    expect(Number(w.fromUnix)).toBe(new Date(2026, 11, 1).getTime() / 1000);
    expect(Number(w.toUnix)).toBe(new Date(2026, 11, 16).getTime() / 1000);
    expect(periodWindow(null)).toEqual({ fromUnix: 0n, toUnix: 0n });
    expect(lastDays(30, new Date(2026, 11, 15))).toEqual({ start: "2026-11-16", end: "2026-12-15" });
  });
});

describe("transfer form: which warehouses a side offers", () => {
  const all = [{ id: "main" }, { id: "cabang" }, { id: "gudang" }];
  const ids = (ws: { id: string }[]) => ws.map((w) => w.id);
  it("someone who only asks gets only pairs the server accepts @TRANSFER-30", () => {
    const mine = new Set(["main"]);
    // Owner / admin: every warehouse on both sides.
    expect(ids(sideChoices(all, null, "cabang"))).toEqual(["main", "cabang", "gudang"]);
    // Nothing on the other side yet, or their own warehouse there: all.
    expect(ids(sideChoices(all, mine, null))).toEqual(["main", "cabang", "gudang"]);
    expect(ids(sideChoices(all, mine, "main"))).toEqual(["main", "cabang", "gudang"]);
    // Another warehouse on the other side: only their own here.
    expect(ids(sideChoices(all, mine, "cabang"))).toEqual(["main"]);
    // A member of no warehouse can pair nothing that is not theirs.
    expect(ids(sideChoices(all, new Set<string>(), "cabang"))).toEqual([]);
  });
});
