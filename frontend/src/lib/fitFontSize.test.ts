import { describe, expect, it } from "vitest";

import { currencyBreak, fitFontSize } from "./fitFontSize";

// A fake font: every character 0.55em wide, plus an absolute letter-spacing that does NOT scale with the size (what an
// inherited `letter-spacing` in px does), so the width is not exactly proportional and the fit has to re-measure.
const font = (chars: number, spacing = 0) => (px: number) => chars * (px * 0.55 + spacing);

describe("fitFontSize", () => {
  it("keeps the CSS size when the figure fits, measuring once", () => {
    let calls = 0;
    const measure = (px: number) => {
      calls++;
      return font(10)(px);
    };
    expect(fitFontSize(measure, 200, 20, 12)).toEqual({ size: 20, fits: true });
    expect(calls).toBe(1);
    // Exactly the room fits too.
    expect(fitFontSize(font(10), 110, 20, 12)).toEqual({ size: 20, fits: true });
  });

  it("shrinks a figure that is too wide to the LARGEST tenth of a pixel that fits", () => {
    // 18 characters ("IDR 14,537,036,892") in a 145 px tile: 198 px at 20 px.
    const measure = font(18);
    const { size, fits } = fitFontSize(measure, 145, 20, 12);
    expect(fits).toBe(true);
    expect(measure(size)).toBeLessThanOrEqual(145);
    expect(measure(size + 0.1)).toBeGreaterThan(145);
    expect(size).toBe(14.6);
  });

  it("still fits when the width is not proportional to the size (absolute letter-spacing)", () => {
    for (const spacing of [-0.5, 0.4, 1.2]) {
      for (const room of [100, 128, 145, 177]) {
        const measure = font(21, spacing);
        const { size, fits } = fitFontSize(measure, room, 20, 6);
        expect(fits, `spacing ${spacing}, room ${room}`).toBe(true);
        expect(measure(size), `spacing ${spacing}, room ${room}`).toBeLessThanOrEqual(room);
        if (size < 20) expect(measure(size + 0.2), `spacing ${spacing}, room ${room}: not shrunk further than needed`).toBeGreaterThan(room);
      }
    }
  });

  it("never goes below the floor, and says when the figure does not fit even there", () => {
    const measure = font(40);
    expect(fitFontSize(measure, 145, 20, 12)).toEqual({ size: 12, fits: false });
    // A figure that fits at the floor (132 px at 12 px) fits.
    expect(fitFontSize(font(20), 133, 20, 12)).toEqual({ size: 12, fits: true });
  });
});

describe("currencyBreak", () => {
  it("splits a money figure after its currency, keeping the minus sign with the currency", () => {
    expect(currencyBreak("Rp\u00a01.234.567.890")).toEqual(["Rp\u00a0", "1.234.567.890"]);
    expect(currencyBreak("-Rp\u00a01.234.567.890")).toEqual(["-Rp\u00a0", "1.234.567.890"]);
    expect(currencyBreak("-IDR\u00a014,537,036,892")).toEqual(["-IDR\u00a0", "14,537,036,892"]);
    expect(currencyBreak("Rp 0")).toEqual(["Rp ", "0"]);
  });

  it("the two halves are the figure exactly", () => {
    for (const v of ["Rp\u00a01.234", "-Rp\u00a01.234", "IDR\u00a09,999,999,999,999", "\u2212Rp\u00a012"]) {
      expect(currencyBreak(v)?.join("")).toBe(v);
    }
  });

  it("leaves a figure with no leading currency whole", () => {
    for (const v of ["12.480", "-1.234", "12,5%", "12.5%", "—", "", "- 12"]) {
      expect(currencyBreak(v), v).toBeNull();
    }
  });
});
