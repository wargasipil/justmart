// The receipt printer a till picked (connector mode), per device. Same key
// and format as the old frontend, so a till keeps its printer across both:
// "<deviceId>|<printerName>", or "" for Auto (the server resolves the saved
// default / the only connected device / the TCP printer).
export const POS_PRINTER_KEY = "justmart_pos_printer";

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

export function savePrinter(v: string) {
  if (v) localStorage.setItem(POS_PRINTER_KEY, v);
  else localStorage.removeItem(POS_PRINTER_KEY);
}

// printRequest: PrintReceipt's target fields for the saved printer.
export function printRequest(saleId: string) {
  const { deviceId, printerName } = decodePrinter(savedPrinter());
  return { saleId, connectorDeviceId: deviceId, printerName };
}
