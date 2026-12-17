import JsBarcode from "jsbarcode";

// CODE128 is the symbology of both label paths: on the thermal printer the
// firmware encodes it (the backend only frames the payload), on a sheet for an
// ordinary printer JsBarcode does it here. Ported from the old frontend's
// lib/barcode.ts. A vetted library on purpose: a wrong hand-made module table
// prints a barcode that looks fine and scans as a different string.

export interface BarcodeOptions {
  // narrow-module width in px (wider = easier to scan).
  width?: number;
  // bar height in px.
  height?: number;
  // print the value as text under the bars.
  displayValue?: boolean;
  fontSize?: number;
  // quiet zone in px; scanners need one.
  margin?: number;
}

// isCode128Encodable: CODE128 code set B carries printable ASCII only
// (0x20-0x7E). Mirrors printer.Code128Encodable on the server, which refuses
// the same SKUs (product.sku_not_printable). Empty is not encodable.
export function isCode128Encodable(value: string): boolean {
  if (!value) return false;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

// renderBarcodeInto draws `value` into an <svg> as CODE128, black on white in
// both themes (a barcode is an optical target: inverted it does not scan).
// False, and the element left empty, when the value cannot be encoded.
export function renderBarcodeInto(svg: SVGSVGElement, value: string, opts: BarcodeOptions = {}): boolean {
  if (!isCode128Encodable(value)) return false;
  try {
    JsBarcode(svg, value, {
      format: "CODE128",
      width: opts.width ?? 2,
      height: opts.height ?? 60,
      displayValue: opts.displayValue ?? true,
      fontSize: opts.fontSize ?? 14,
      margin: opts.margin ?? 10,
      background: "#ffffff",
      lineColor: "#000000",
    });
    return true;
  } catch {
    return false;
  }
}

// barcodeSvgMarkup is standalone <svg> markup, for a document React does not
// render (the print sheet) and for the preview. "" when not encodable.
export function barcodeSvgMarkup(value: string, opts: BarcodeOptions = {}): string {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  if (!renderBarcodeInto(svg, value, opts)) return "";
  return new XMLSerializer().serializeToString(svg);
}
