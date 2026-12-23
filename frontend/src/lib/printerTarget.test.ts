// Every PC keeps its own receipt printer (client report 2026-12-23). The old
// cashier (served at /lama in v2, and all of v1.7.0) dropped the pick in an
// effect while the connector list was still loading, so every till printed to
// the shop default. The pick now survives an empty list and a list without its
// computer, shows offline, and only the user's pick changes it.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  POS_PRINTER_DEVICE_KEY,
  POS_PRINTER_KEY,
  printerChoices,
  savePosPrinter,
  savedPrinterTarget,
} from "./printerTarget";

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

describe("this PC's receipt printer (old cashier)", () => {
  let store: ReturnType<typeof fakeStorage>;
  beforeEach(() => {
    store = fakeStorage();
    vi.stubGlobal("localStorage", store);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a saved pick survives an empty list and a list without its computer @PRINTER-2", () => {
    savePosPrinter("dev-2|EPSON-2", "KASIR-2");
    expect(store.raw.get(POS_PRINTER_DEVICE_KEY)).toBe("KASIR-2");
    const mine = store.raw.get(POS_PRINTER_KEY) ?? "";

    // Loading (empty): listed, offline, with its remembered name.
    expect(printerChoices([], mine, "KASIR-2")).toEqual([
      { value: mine, printerName: "EPSON-2", deviceName: "KASIR-2", offline: true },
    ]);
    // Only another PC online: kept first, offline.
    const other = { deviceId: "dev-1", deviceName: "KASIR-1", printerNames: ["EPSON-1"] };
    expect(printerChoices([other], mine, "KASIR-2").map((c) => [c.value, c.offline])).toEqual([
      [mine, true],
      ["dev-1|EPSON-1", false],
    ]);
    // Back online: listed once, not offline.
    const own = { deviceId: "dev-2", deviceName: "KASIR-2", printerNames: ["EPSON-2"] };
    expect(printerChoices([other, own], mine).filter((c) => c.value === mine)).toEqual([
      { value: mine, printerName: "EPSON-2", deviceName: "KASIR-2", offline: false },
    ]);
    // Still this PC's target (reprints from order history read it too).
    expect(savedPrinterTarget()).toEqual({ deviceId: "dev-2", printerName: "EPSON-2" });
    // Only the user clears it.
    savePosPrinter("");
    expect(store.raw.size).toBe(0);
  });

  it("the POS hook never clears the pick on its own @PRINTER-2", () => {
    const src = readFileSync(join(__dirname, "..", "routes", "pos", "usePosPrinter.ts"), "utf8");
    expect(src).not.toMatch(/useEffect/);
    expect(src).not.toMatch(/removeItem\(/);
    // the only write is the user's pick
    expect(src.match(/savePosPrinter\(/g)).toHaveLength(1);
  });
});
