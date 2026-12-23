// Every PC keeps its own receipt printer (client report 2026-12-23): the pick
// survives an empty / still-loading connector list and a list without its
// computer, shows as offline, and only the user's own pick changes it.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodePrinter, POS_PRINTER_DEVICE_KEY, POS_PRINTER_KEY, printerChoices, printRequest, savedPrinter, savedPrinterDevice, savePrinter } from "./printer";

function fakeStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

const pc1 = { deviceId: "dev-1", deviceName: "KASIR-1", printerNames: ["EPSON-1"] };
const pc2 = { deviceId: "dev-2", deviceName: "KASIR-2", printerNames: ["EPSON-2", "XP-58"] };

describe("this PC's receipt printer", () => {
  let store: ReturnType<typeof fakeStorage>;
  beforeEach(() => {
    store = fakeStorage();
    vi.stubGlobal("localStorage", store);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("a saved pick survives an empty or loading list and a list without its computer, marked offline @PRINTER-1", () => {
    const mine = encodePrinter("dev-2", "EPSON-2");
    savePrinter(mine, "KASIR-2");
    expect(store.raw.get(POS_PRINTER_KEY)).toBe("dev-2|EPSON-2");
    expect(store.raw.get(POS_PRINTER_DEVICE_KEY)).toBe("KASIR-2");

    // The connector list is still loading (empty): the pick is listed, offline, with its name.
    expect(printerChoices([], savedPrinter(), savedPrinterDevice())).toEqual([
      { value: mine, printerName: "EPSON-2", deviceName: "KASIR-2", offline: true },
    ]);
    // Only ANOTHER PC is online: the pick stays first, offline; the other PC's printer is offered too.
    const withOther = printerChoices([pc1], savedPrinter(), savedPrinterDevice());
    expect(withOther[0]).toEqual({ value: mine, printerName: "EPSON-2", deviceName: "KASIR-2", offline: true });
    expect(withOther.map((c) => c.value)).toEqual([mine, "dev-1|EPSON-1"]);
    // Its computer is online without that printer: offline, named by the live computer.
    expect(printerChoices([{ ...pc2, deviceName: "KASIR-2B", printerNames: ["XP-58"] }], mine)[0]).toMatchObject({ offline: true, deviceName: "KASIR-2B" });
    // Back online: not offline, and listed once.
    const back = printerChoices([pc1, pc2], mine);
    expect(back.filter((c) => c.value === mine)).toEqual([{ value: mine, printerName: "EPSON-2", deviceName: "KASIR-2", offline: false }]);

    // Nothing above touched the storage: the print request still targets this PC's printer.
    expect(store.raw.get(POS_PRINTER_KEY)).toBe("dev-2|EPSON-2");
    expect(printRequest("s1")).toEqual({ saleId: "s1", connectorDeviceId: "dev-2", printerName: "EPSON-2" });
    // No pick (Otomatis) = no extra row; the server's fallback decides.
    expect(printerChoices([pc1], "")).toHaveLength(1);
    // Only the user clears it.
    savePrinter("");
    expect(store.raw.size).toBe(0);
  });

  it("only the user's pick writes the printer: no screen clears it @PRINTER-1", () => {
    // The old cashier erased the pick in an effect while the connector list was
    // loading, so every till fell back to the shop default printer. Any write
    // must go through useTillPrinter.pick.
    const root = join(__dirname, "..", "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          const src = readFileSync(p, "utf8");
          const writes = /savePrinter\(|removeItem\(POS_PRINTER_KEY|setItem\(POS_PRINTER_KEY|"justmart_pos_printer"\)/.test(src);
          if (writes && !/core[\\/]lib[\\/]printer\.ts$|core[\\/]routes[\\/]pos[\\/]useTillPrinter\.ts$/.test(p)) offenders.push(p);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
    const hook = readFileSync(join(root, "core", "routes", "pos", "useTillPrinter.ts"), "utf8");
    expect(hook).not.toMatch(/useEffect/);
  });
});
