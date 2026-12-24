import { describe, expect, it } from "vitest";

import { DRAWER_KEY, savedDrawerId, shiftGate } from "./shiftGate";

const store = (v: string | null) => ({ getItem: (k: string) => (k === DRAWER_KEY ? v : null) });

describe("shiftGate", () => {
  it("reads this PC's drawer per warehouse from the new Kasir's key", () => {
    expect(savedDrawerId(store(JSON.stringify({ wh1: "d1" })), "wh1")).toBe("d1");
    expect(savedDrawerId(store(JSON.stringify({ wh1: "d1" })), "wh2")).toBe("");
    expect(savedDrawerId(store("not json"), "wh1")).toBe("");
    expect(savedDrawerId(store(null), "wh1")).toBe("");
  });

  it("blocks only when the setting is on and no shift is open", () => {
    expect(shiftGate({ requireShift: true, drawer: { name: "Laci 1" } })).toEqual({ shiftId: "", blocked: true, drawerName: "Laci 1" });
    expect(shiftGate({ requireShift: true, shift: { id: "s1" } }).blocked).toBe(false);
    expect(shiftGate({ requireShift: false, shift: { id: "s1" } })).toEqual({ shiftId: "s1", blocked: false, drawerName: "" });
    expect(shiftGate({ requireShift: false }).blocked).toBe(false);
    expect(shiftGate(undefined).blocked).toBe(false);
  });
});
