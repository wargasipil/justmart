// Shared receipt-printer target (connector mode). The cashier's chosen printer
// is persisted per device under this key so it sticks across sales — and so
// reprints from order history target the same printer POS uses. Value is
// "<deviceId>|<printerName>", or "" for Auto (server resolves the saved default
// / sole connected device / TCP).
export const POS_PRINTER_KEY = "justmart_pos_printer";
// The picked device's name, so an offline pick still reads "KASIR-2 · EPSON-2"
// (same key as frontend_v2's core/lib/printer.ts).
export const POS_PRINTER_DEVICE_KEY = "justmart_pos_printer_device";

// decodePrinter splits the persisted "<deviceId>|<printerName>" value. Split on
// the FIRST "|" — deviceId is a uuid (no "|"); a printer name may contain one.
export function decodePrinter(v: string): { deviceId: string; printerName: string } {
  if (!v) return { deviceId: "", printerName: "" };
  const i = v.indexOf("|");
  return i < 0
    ? { deviceId: v, printerName: "" }
    : { deviceId: v.slice(0, i), printerName: v.slice(i + 1) };
}

// savedPrinterTarget reads the persisted POS printer choice. An empty result
// (no choice, or a TCP/no-connector shop) lets the server resolve the saved
// default / sole connected device / TCP address.
export function savedPrinterTarget(): { deviceId: string; printerName: string } {
  return decodePrinter(localStorage.getItem(POS_PRINTER_KEY) ?? "");
}

export type PrinterConnector = { deviceId: string; deviceName: string; printerNames: readonly string[] };
export type PrinterChoice = { value: string; printerName: string; deviceName: string; offline: boolean };

// printerChoices: every connected printer, plus this PC's pick when it is not
// among them (offline, listed first). Every PC keeps ITS OWN pick until the
// user changes it: it is never dropped because the connector list is empty,
// still loading, or missing its computer (that erased the pick on page load
// and sent every till to the shop default printer, client report 2026-12-23).
export function printerChoices(
  connectors: readonly PrinterConnector[],
  value: string,
  rememberedDevice = "",
): PrinterChoice[] {
  const out: PrinterChoice[] = connectors.flatMap((c) =>
    c.printerNames.map((p) => ({ value: `${c.deviceId}|${p}`, printerName: p, deviceName: c.deviceName, offline: false })),
  );
  if (value && !out.some((o) => o.value === value)) {
    const { deviceId, printerName } = decodePrinter(value);
    const live = connectors.find((c) => c.deviceId === deviceId);
    out.unshift({ value, printerName, deviceName: live?.deviceName || rememberedDevice || deviceId.slice(0, 8), offline: true });
  }
  return out;
}

// savePosPrinter: the USER's pick (the only thing that changes or clears it).
export function savePosPrinter(value: string, deviceName = "") {
  if (value) {
    localStorage.setItem(POS_PRINTER_KEY, value);
    if (deviceName) localStorage.setItem(POS_PRINTER_DEVICE_KEY, deviceName);
    else localStorage.removeItem(POS_PRINTER_DEVICE_KEY);
  } else {
    localStorage.removeItem(POS_PRINTER_KEY);
    localStorage.removeItem(POS_PRINTER_DEVICE_KEY);
  }
}
