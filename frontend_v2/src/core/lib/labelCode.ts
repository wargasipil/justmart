import { barcodeSvgMarkup, isCode128Encodable } from "./barcode";
import type { LabelMode } from "./labelSheet";
import { qrSvgMarkup } from "./qr";

// labelCodeMarkup is a label's code as <svg> markup, the same value either
// way (the SKU, what the till looks a scan up by): a CODE128 barcode with the
// SKU under it, or a QR code (the sheet prints the SKU under it itself). ""
// when the SKU cannot be printed (non-ASCII), the same rule as the server.
export function labelCodeMarkup(sku: string, mode: LabelMode): string {
  if (!isCode128Encodable(sku)) return "";
  return mode === "qr" ? qrSvgMarkup(sku, { module: 4 }) : barcodeSvgMarkup(sku, { width: 2, height: 50, fontSize: 13, margin: 4 });
}
