// The receipt printer a till picked (connector mode), per device. Same key
// and format as the old frontend, so a till keeps its printer across both:
// "<deviceId>|<printerName>", or "" for Auto (the server resolves the saved
// default / the only connected device / the TCP printer).
//
// Every PC keeps ITS OWN pick until the user changes it (client report,
// 2026-12-23: tills on different PCs ended up printing on the same device).
// Nothing erases it automatically: not an empty or still-loading connector
// list, not its computer being offline for a moment. An offline pick stays in
// the menu marked offline, and printing to it fails with an error naming that
// computer instead of silently falling back to another PC's printer.
export const POS_PRINTER_KEY = "justmart_pos_printer";
// The picked device's name, remembered so an offline pick still reads as
// "EPSON-1 · KASIR-2" (the server only lists connected devices).
export const POS_PRINTER_DEVICE_KEY = "justmart_pos_printer_device";

export function decodePrinter(v: string): { deviceId: string; printerName: string } {
  if (!v) return { deviceId: "", printerName: "" };
  const i = v.indexOf("|");
  return i < 0 ? { deviceId: v, printerName: "" } : { deviceId: v.slice(0, i), printerName: v.slice(i + 1) };
}

export const encodePrinter = (deviceId: string, printerName: string) => (deviceId ? `${deviceId}|${printerName}` : "");

export function savedPrinter(): string {
  try {
    return localStorage.getItem(POS_PRINTER_KEY) ?? "";
  } catch {
    return "";
  }
}

export function savedPrinterDevice(): string {
  try {
    return localStorage.getItem(POS_PRINTER_DEVICE_KEY) ?? "";
  } catch {
    return "";
  }
}

// savePrinter: the USER's pick (the only thing that changes or clears it).
export function savePrinter(v: string, deviceName = "") {
  if (v) {
    localStorage.setItem(POS_PRINTER_KEY, v);
    if (deviceName) localStorage.setItem(POS_PRINTER_DEVICE_KEY, deviceName);
    else localStorage.removeItem(POS_PRINTER_DEVICE_KEY);
  } else {
    localStorage.removeItem(POS_PRINTER_KEY);
    localStorage.removeItem(POS_PRINTER_DEVICE_KEY);
  }
}

// printRequest: PrintReceipt's target fields for the saved printer.
export function printRequest(saleId: string) {
  const { deviceId, printerName } = decodePrinter(savedPrinter());
  return { saleId, connectorDeviceId: deviceId, printerName };
}

export interface PrinterConnector {
  deviceId: string;
  deviceName: string;
  printerNames: readonly string[];
}

export interface PrinterChoice {
  value: string;
  printerName: string;
  deviceName: string;
  /** The till's own pick whose computer or printer is not connected now. */
  offline: boolean;
}

// printerChoices: every connected printer, plus the till's pick when it is not
// among them (offline, listed first). Pure: the pick is never dropped.
export function printerChoices(connectors: readonly PrinterConnector[], value: string, rememberedDevice = ""): PrinterChoice[] {
  const out: PrinterChoice[] = connectors.flatMap((c) =>
    c.printerNames.map((p) => ({ value: encodePrinter(c.deviceId, p), printerName: p, deviceName: c.deviceName, offline: false })),
  );
  if (value && !out.some((o) => o.value === value)) {
    const { deviceId, printerName } = decodePrinter(value);
    const live = connectors.find((c) => c.deviceId === deviceId);
    out.unshift({ value, printerName, deviceName: live?.deviceName || rememberedDevice || deviceId.slice(0, 8), offline: true });
  }
  return out;
}

// pickIsOffline: the till has a pick and it is not connected right now.
export const pickIsOffline = (connectors: readonly PrinterConnector[], value: string) =>
  printerChoices(connectors, value).some((o) => o.offline);
