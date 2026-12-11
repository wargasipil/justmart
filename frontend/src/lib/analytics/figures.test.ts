import { describe, expect, it } from "vitest";

import { NO_FIGURE, formatFigure, formatFigureTick, isWholeKind } from "./figures";

// Intl output uses narrow/no-break spaces in some locales: compare with every kind of space folded to a plain one.
const plain = (s: string) => s.replace(/[\u00a0\u202f]/g, " ");

describe("a figure", () => {
  it("reads — when the answer did not carry it, never 0", () => {
    expect(formatFigure("money", undefined, "id")).toBe(NO_FIGURE);
    expect(formatFigure("count", undefined, "en")).toBe(NO_FIGURE);
    expect(formatFigure("ratio", Number.NaN, "en")).toBe(NO_FIGURE);
  });

  it("reads a zero that happened as 0", () => {
    expect(formatFigure("count", 0, "en")).toBe("0");
    expect(plain(formatFigure("money", 0, "id"))).toBe("Rp 0");
  });

  it("formats money and positions as Rupiah with no fraction", () => {
    expect(plain(formatFigure("money", 1234567, "id"))).toBe("Rp 1.234.567");
    expect(plain(formatFigure("position", 1234567, "id"))).toBe("Rp 1.234.567");
    expect(plain(formatFigure("money", 1234567, "en"))).toBe("IDR 1,234,567");
  });

  it("puts the sign before the Rupiah on a loss", () => {
    expect(plain(formatFigure("money", -2500, "id"))).toBe("-Rp 2.500");
  });

  it("formats counts and unit positions as grouped whole numbers", () => {
    expect(formatFigure("count", 12345, "id")).toBe("12.345");
    expect(formatFigure("unitsPosition", 12345, "en")).toBe("12,345");
  });

  it("formats a ratio as a percentage to two places", () => {
    expect(formatFigure("ratio", 0.125, "en")).toBe("12.5%");
    expect(plain(formatFigure("ratio", 0.12345, "id"))).toBe("12,35%");
  });
});

describe("an axis tick", () => {
  it("is compact, with no currency symbol", () => {
    expect(formatFigureTick("money", 1_300_000, "en")).toBe("1.3M");
    expect(plain(formatFigureTick("position", 1_300_000, "id"))).toBe("1,3 jt");
    expect(formatFigureTick("count", 900, "en")).toBe("900");
  });

  it("is a whole percentage for a ratio", () => {
    expect(formatFigureTick("ratio", 0.5, "en")).toBe("50%");
  });

  it("never falls between whole figures: only a ratio's axis has fractions", () => {
    for (const kind of ["count", "unitsPosition", "money", "position"] as const) {
      expect(isWholeKind(kind), kind).toBe(true);
    }
    expect(isWholeKind("ratio")).toBe(false);
  });
});
