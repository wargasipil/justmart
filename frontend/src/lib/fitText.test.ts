import { describe, expect, it } from "vitest";

import { fitText, textMeasurer } from "./fitText";

// A fake font: capitals and digits 10px wide, everything else 6px, the ellipsis 8px. Wide enough apart that a cut by
// character count and a cut by width give different answers.
const measure = (s: string) =>
  Array.from(s).reduce((w, c) => w + (c === "…" ? 8 : /[A-Z0-9]/.test(c) ? 10 : 6), 0);

describe("fitText", () => {
  it("keeps a label that fits, whole", () => {
    expect(fitText("Paracetamol", 200, measure)).toBe("Paracetamol");
    expect(fitText("ABCDE", 50, measure)).toBe("ABCDE"); // exactly the width
  });

  it("cuts by WIDTH: the same length fits in lowercase and not in capitals", () => {
    expect(fitText("abcdefghij", 60, measure)).toBe("abcdefghij");
    const caps = fitText("ABCDEFGHIJ", 60, measure);
    expect(caps).toBe("ABCDE…");
    expect(measure(caps)).toBeLessThanOrEqual(60);
  });

  it("keeps the LONGEST prefix that fits with the ellipsis", () => {
    // "RP MX…" = 54 ≤ 60; "RP MXH…" = 64 > 60.
    expect(fitText("RP MXH3MKR5V2", 60, measure)).toBe("RP MX…");
    // Against a linear scan: the longest prefix (trailing spaces dropped) + "…" that fits.
    const name = "RP MXH3MKR5V2 SIRUP 60ML";
    const cut = (n: number) => Array.from(name).slice(0, n).join("").trimEnd() + "…";
    for (const width of [20, 37, 64, 99, 120, 160]) {
      let best = 0;
      for (let n = 1; n < name.length; n++) if (measure(cut(n)) <= width) best = n;
      const out = fitText(name, width, measure);
      expect(out, `width ${width}`).toBe(cut(best));
      expect(measure(out)).toBeLessThanOrEqual(width);
    }
  });

  it("drops the spaces before the ellipsis", () => {
    expect(fitText("ab cd", 23, measure)).toBe("ab…");
  });

  it("is only the ellipsis, then nothing, when the room is tiny", () => {
    expect(fitText("ABC", 9, measure)).toBe("…");
    expect(fitText("ABC", 5, measure)).toBe("");
  });

  it("never splits a surrogate pair", () => {
    // An emoji is 12px wide; half of one (a lone surrogate) would measure 6px and slip into a room the whole one
    // cannot use.
    const wide = (s: string) =>
      Array.from(s).reduce((w, c) => w + ((c.codePointAt(0) ?? 0) > 0xffff ? 12 : 6), 0);
    expect(fitText("ab😀cd", 25, wide)).toBe("ab…");
    expect(fitText("ab😀cd", 30, wide)).toBe("ab😀…");
  });
});

describe("textMeasurer off the DOM", () => {
  it("estimates every character at 0.95em, so an estimate only ever cuts short", () => {
    const m = textMeasurer(12);
    expect(m("WWWW")).toBeCloseTo(4 * 12 * 0.95);
    expect(m("")).toBe(0);
  });
});
