// Cutting a label to a PIXEL width, not a character count. A count is wrong for any text you did not write: 18
// capitals or digits at 12px are wider than 18 lowercase letters by a third, so a fixed cut that fits "Paracetamol
// 500mg" still runs "RP MXH3MKR5V2 SIRUP" off the chart's edge. Measure, then keep the longest prefix that fits.

/** The width of `text` in px, in the font the label is drawn in. */
export type MeasureText = (text: string) => number;

const ELLIPSIS = "…";

/**
 * `text` itself when it fits `maxWidth`, else its longest prefix that fits WITH a trailing "…" (trailing spaces before
 * the "…" dropped), else just "…", else "" when not even that fits. Cuts on code points, so an emoji or another
 * surrogate pair is never split in half.
 */
export function fitText(text: string, maxWidth: number, measure: MeasureText): string {
  if (measure(text) <= maxWidth) return text;
  const chars = Array.from(text);
  const cut = (n: number) => chars.slice(0, n).join("").trimEnd() + ELLIPSIS;

  // The widest prefix that fits: widths grow with the prefix, so a binary search over its length finds it.
  let lo = 0;
  let hi = chars.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(cut(mid)) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  if (lo > 0) return cut(lo);
  return measure(ELLIPSIS) <= maxWidth ? ELLIPSIS : "";
}

/**
 * A MeasureText for `fontSize`px text in the page's body font (the font an SVG label inherits), on a canvas, with
 * each width cached. Off the DOM (a unit test, a server) it estimates every character at its widest common width
 * (0.95em, a capital W), so an estimate can only cut a label short, never let one overflow.
 */
export function textMeasurer(fontSize: number): MeasureText {
  let ctx: CanvasRenderingContext2D | null | undefined;
  const cache = new Map<string, number>();

  return (text) => {
    const hit = cache.get(text);
    if (hit !== undefined) return hit;
    if (ctx === undefined) ctx = canvasContext(fontSize);
    const width = ctx ? ctx.measureText(text).width : Array.from(text).length * fontSize * 0.95;
    cache.set(text, width);
    return width;
  };
}

function canvasContext(fontSize: number): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return null;
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  ctx.font = `${fontSize}px ${family}`;
  return ctx;
}
