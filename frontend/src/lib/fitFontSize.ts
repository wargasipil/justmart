// A figure that must be read WHOLE, shrunk to fit its box instead of cut or wrapped. A summary tile's value is an exact
// figure: a cut "Rp 14.537.03…" or a compact "Rp 14,5 M" is a different number, and a figure broken across lines
// misreads ("-" alone on one line, "Rp 1.234.567.890" below it, reads as a positive balance). So the value stays on
// ONE line and its font steps down until it fits, never below a floor; only a figure too wide even at the floor lets its
// currency take a line of its own (the number itself is never broken).

import { type RefObject, useLayoutEffect } from "react";

/** The printed width of the text, in px, at a font size of `px`. */
export type MeasureAt = (px: number) => number;

/** Down to a tenth of a pixel. */
const tenth = (px: number) => Math.floor(px * 10 + 1e-6) / 10;

/**
 * The largest font size (to a tenth of a pixel) between `min` and `max` at which the text fits `available` px, and
 * whether it fits at all (false = too wide even at `min`, which is then the size). A few measurements, never a search:
 * width grows in proportion to the size give or take the font's hinting, so the size steps straight down to the
 * proportional one (and a tenth at a time while that still overflows), then once up along the line through the two
 * sizes measured, which is exact when part of the width does not scale (an absolute letter-spacing).
 */
export function fitFontSize(measureAt: MeasureAt, available: number, max: number, min: number): { size: number; fits: boolean } {
  const maxWidth = measureAt(max);
  if (maxWidth <= available) return { size: max, fits: true };

  let size = max;
  let width = maxWidth;
  for (let step = 0; width > available && size > min && step < 12; step++) {
    const proportional = tenth((size * available) / width);
    size = Math.max(min, proportional < size ? proportional : Math.round((size - 0.1) * 10) / 10);
    width = measureAt(size);
  }
  if (width > available) return { size, fits: false };

  const slope = (maxWidth - width) / (max - size);
  if (slope > 0) {
    const better = Math.min(tenth(size + (available - width) / slope), tenth(max - 0.1));
    if (better > size && measureAt(better) <= available) size = better;
  }

  return { size, fits: true };
}

/**
 * A figure split where its currency may give way to a line break, as [currency, number] (["-Rp ", "1.234.567.890"],
 * ["IDR ", "1,234"]), or null for a figure with no leading currency (a count, a percentage, "—"). The currency keeps
 * its minus sign and the space after it, so the two halves joined are the figure exactly.
 */
export function currencyBreak(value: string): [string, string] | null {
  const m = /^(\D*?[\s\u00a0\u202f])(\d.*)$/.exec(value);
  if (!m || !/[^\s\u00a0\u202f\-\u2212]/.test(m[1])) return null;

  return [m[1], m[2]];
}

/**
 * Keeps `textRef` (the figure, an element inside `boxRef`) on one line within `boxRef`'s width by setting `boxRef`'s
 * font size: the size its CSS gives it when the figure fits, smaller (never below `minPx`) when not. Refits when the
 * text changes and when the box's width does (a rotated phone, a resized window). The figure is measured `nowrap`;
 * only when it is too wide even at `minPx` does `textRef` get `data-overflow`, and the caller's CSS decides where it may
 * then break (SummaryTile puts the currency on a line of its own). Not a `<wbr>`: Chromium breaks at one even inside
 * `nowrap`, so the figure measured as fitting while it was printed on two lines.
 *
 * The box's width must not depend on its text (a block, or a stretched flex item), or the fit would chase itself.
 */
export function useFitFontSize(
  boxRef: RefObject<HTMLElement | null>,
  textRef: RefObject<HTMLElement | null>,
  text: string,
  minPx: number,
) {
  useLayoutEffect(() => {
    const box = boxRef.current;
    const el = textRef.current;
    if (!box || !el) return;

    let fittedTo = -1;
    const fit = () => {
      const room = box.getBoundingClientRect().width;
      if (room === fittedTo) return;
      fittedTo = room;
      box.style.fontSize = "";
      el.style.whiteSpace = "nowrap";
      delete el.dataset.overflow;
      // Not laid out (a hidden tab, a closed drawer): nothing to measure against; the observer refits once it shows.
      if (room <= 0) return;

      const max = parseFloat(getComputedStyle(box).fontSize);
      const { size, fits } = fitFontSize(
        (px) => {
          box.style.fontSize = `${px}px`;
          return el.getBoundingClientRect().width;
        },
        room,
        max,
        Math.min(minPx, max),
      );
      box.style.fontSize = size < max ? `${size}px` : "";
      if (!fits) el.dataset.overflow = "";
    };

    fit();
    // Refit on the next frame, outside the observer's callback: a fit that changes the box's height (the currency
    // taking its own line) would otherwise be reported as a ResizeObserver loop.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(box);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [boxRef, textRef, text, minPx]);
}
