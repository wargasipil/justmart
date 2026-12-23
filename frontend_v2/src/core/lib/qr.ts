import QRCode from "qrcode";

// QR codes for product labels (card CF3), the 2D counterpart of barcode.ts.
// The symbol comes from the `qrcode` library (a vetted encoder: a hand-made
// QR table prints a code that looks fine and scans as garbage); this file
// only draws its module grid as SVG squares, black on white in both themes.
// It carries the SAME value as the barcode (the SKU), so the till finds the
// product when a 2D scanner reads it. Only 2D (camera / imager) scanners read
// a QR; a laser scanner does not.

export interface QrOptions {
  // size of one module in px (the SVG scales anyway; this fixes its intrinsic size).
  module?: number;
  // quiet zone in modules; scanners need 4.
  margin?: number;
}

// qrSvgMarkup is standalone <svg> markup of value as a QR code (error
// correction M), for the A4 sheet and the previews. "" when value is empty
// or too long to encode.
export function qrSvgMarkup(value: string, opts: QrOptions = {}): string {
  if (!value) return "";
  let modules: { size: number; get(row: number, col: number): number | boolean };
  try {
    modules = QRCode.create(value, { errorCorrectionLevel: "M" }).modules;
  } catch {
    return "";
  }
  const m = opts.module ?? 4;
  const margin = opts.margin ?? 4;
  const n = modules.size;
  const side = (n + 2 * margin) * m;
  let path = "";
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (modules.get(y, x)) path += `M${(x + margin) * m} ${(y + margin) * m}h${m}v${m}h-${m}z`;
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges" data-qr="${n}">` +
    `<rect width="${side}" height="${side}" fill="#ffffff"/><path d="${path}" fill="#000000"/></svg>`
  );
}

// qrModules is the encoded grid (true = black), for tests: what the SVG must draw.
export function qrModules(value: string): boolean[][] {
  const mod = QRCode.create(value, { errorCorrectionLevel: "M" }).modules;
  return Array.from({ length: mod.size }, (_, y) => Array.from({ length: mod.size }, (_, x) => !!mod.get(y, x)));
}
