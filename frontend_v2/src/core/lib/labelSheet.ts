// The browser half of "Cetak label": barcode labels laid out as a grid on
// ordinary paper (A4 sticker sheets) and handed to the OS print dialog. The
// thermal half goes through PrintProductLabel on the server. Ported from the
// old frontend's lib/labelSheet.ts; the barcode markup is passed in (made by
// barcodeSvgMarkup) so the layout stays a pure function.

export interface LabelSpec {
  name: string;
  sku: string;
  // the selling unit the price belongs to; "" hides the suffix.
  unitName: string;
  // already formatted for the locale.
  price: string;
}

export interface SheetOptions {
  // labels per row, 1..MAX_SHEET_COLUMNS.
  columns: number;
  // how many identical labels, 1..MAX_LABEL_COPIES.
  copies: number;
}

// Matches printer.MaxLabelCopies on the server (the thermal path clamps to it).
export const MAX_LABEL_COPIES = 100;
export const MAX_SHEET_COLUMNS = 6;
export const DEFAULT_SHEET_COLUMNS = 3;

// clampInt reads a typed number into [min, max]; empty or not a number = min.
export function clampInt(raw: string | number, min: number, max: number): number {
  const n = typeof raw === "number" ? Math.floor(raw) : Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

// sheetRows: how many rows of labels the sheet has.
export function sheetRows(opts: SheetOptions): number {
  const columns = clampInt(opts.columns, 1, MAX_SHEET_COLUMNS);
  const copies = clampInt(opts.copies, 1, MAX_LABEL_COPIES);
  return Math.ceil(copies / columns);
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function priceText(label: LabelSpec): string {
  return label.unitName ? `${label.price} / ${label.unitName}` : label.price;
}

// buildLabelSheetHtml is the whole document for a sheet: `copies` identical
// labels (name, barcode, price per unit) in `columns` columns, a faint dashed
// cut line around each, never split across pages. "" without a barcode (an
// SKU CODE128 cannot carry): a label with no barcode is worse than none.
// `mode` "qr" means barcodeSvg is a QR (lib/qr) and the SKU is printed under it.
export function buildLabelSheetHtml(label: LabelSpec, opts: SheetOptions, title: string, barcodeSvg: string, mode: LabelMode = "barcode"): string {
  const copies = clampInt(opts.copies, 1, MAX_LABEL_COPIES);
  return buildLabelsSheetHtml([{ label, code: barcodeSvg, copies }], { columns: opts.columns, mode }, title);
}

// Barcode (CODE128, any scanner) or QR (2D scanners only); both carry the SKU.
export type LabelMode = "barcode" | "qr";

// The most labels one job prints: the bulk dialog says so and stops there,
// and the server refuses more on the thermal path (printer.MaxLabelsPerJob).
export const MAX_LABELS_PER_JOB = 300;

// One product's share of a sheet: its label, its code's markup (barcode or
// QR, made by the caller) and how many copies.
export interface SheetCell {
  label: LabelSpec;
  code: string;
  copies: number;
}

// sheetLabelCount is how many labels the cells make (each at least one).
export function sheetLabelCount(cells: readonly Pick<SheetCell, "copies">[]): number {
  return cells.reduce((n, c) => n + clampInt(c.copies, 1, MAX_LABELS_PER_JOB), 0);
}

// buildLabelsSheetHtml lays out many products' labels on one sheet, in the
// order given, every cell's copies one after the other. "" when a cell has no
// code (the caller leaves unprintable SKUs out) or when the job is over
// MAX_LABELS_PER_JOB (refused, never trimmed: a short run looks complete).
export function buildLabelsSheetHtml(cells: readonly SheetCell[], opts: { columns: number; mode?: LabelMode }, title: string): string {
  if (cells.length === 0 || cells.some((c) => !c.code)) return "";
  if (sheetLabelCount(cells) > MAX_LABELS_PER_JOB) return "";
  const columns = clampInt(opts.columns, 1, MAX_SHEET_COLUMNS);
  const mode = opts.mode ?? "barcode";
  const body = cells
    .map((c) => {
      const sku = mode === "qr" ? `<div class="sku">${escapeHtml(c.label.sku)}</div>` : "";
      const cell = `<div class="label"><div class="name">${escapeHtml(c.label.name)}</div><div class="code ${mode}">${c.code}</div>${sku}<div class="price">${escapeHtml(priceText(c.label))}</div></div>`;
      return cell.repeat(clampInt(c.copies, 1, MAX_LABELS_PER_JOB));
    })
    .join("");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  @page { size: A4; margin: 8mm; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; box-sizing: border-box; }
  body { margin: 0; background: #fff; color: #000; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  .sheet { display: grid; grid-template-columns: repeat(${columns}, 1fr); gap: 4mm; }
  .label { border: 1px dashed #bbb; border-radius: 2mm; padding: 2mm; text-align: center; break-inside: avoid; page-break-inside: avoid; background: #fff; }
  .name { font-size: 10pt; font-weight: 600; line-height: 1.2; margin-bottom: 1mm; overflow-wrap: anywhere; }
  .code svg { max-width: 100%; height: auto; }
  .code.qr svg { width: 100%; max-width: 26mm; height: auto; display: block; margin: 0 auto; }
  .sku { font-size: 8pt; font-family: ui-monospace, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
  .price { font-size: 12pt; font-weight: 700; margin-top: 1mm; }
</style>
</head>
<body>
<div class="sheet" data-columns="${columns}" data-copies="${sheetLabelCount(cells)}" data-mode="${mode}">${body}</div>
</body>
</html>`;
}

// printHtml renders a document into a hidden iframe and opens the print
// dialog (an iframe, not window.open: a popup blocker may swallow a window,
// and the app's own styles stay out of the printout).
export function printHtml(html: string, title: string): void {
  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("title", title);
  iframe.setAttribute("data-testid", "label-sheet-print");
  Object.assign(iframe.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", visibility: "hidden" });
  iframe.onload = () => {
    const win = iframe.contentWindow;
    if (!win) {
      iframe.remove();
      return;
    }
    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      window.setTimeout(() => iframe.remove(), 0);
    };
    // print() is modal in Chrome but returns at once in Firefox: afterprint is
    // the real end, with a long timeout in case it never fires.
    win.addEventListener("afterprint", cleanup, { once: true });
    window.setTimeout(cleanup, 60_000);
    win.focus();
    win.print();
  };
  iframe.srcdoc = html;
  document.body.appendChild(iframe);
}
