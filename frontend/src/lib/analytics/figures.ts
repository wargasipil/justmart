// A FIGURE AS ITS STAT TYPE READS (CLAUDE.md "Analytics revamp": every number field carries its `field_stat_type`):
//
//   count, unitsPosition   a grouped whole number              1.234
//   money, position        Rupiah, no fraction                 Rp 1.234.567  (−Rp before a loss)
//   ratio                  a percentage, up to two places      12,5%
//
// A figure the answer did not carry reads "—", never 0: a row the server left out has no figures (provider.ts), and a
// zero that never happened would read as a real one.
//
// Plain TS with no React and no i18n instance: the caller passes the locale (`i18n.language`), so the unit tests run in
// Node and the table, the headline and the graph all format through the one function.

import { type FieldKind, isMoneyKind } from "./catalogue";

/** What an absent figure reads. */
export const NO_FIGURE = "—";

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(locale: string, name: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${name}`;
  let fmt = formatters.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale || "id", opts);
    formatters.set(key, fmt);
  }

  return fmt;
}

const MONEY: Intl.NumberFormatOptions = { style: "currency", currency: "IDR", maximumFractionDigits: 0 };
const WHOLE: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };
const PERCENT: Intl.NumberFormatOptions = { style: "percent", maximumFractionDigits: 2 };
const COMPACT: Intl.NumberFormatOptions = { notation: "compact", maximumFractionDigits: 1 };
const PERCENT_TICK: Intl.NumberFormatOptions = { style: "percent", maximumFractionDigits: 0 };

/** A figure in a table cell, a headline tile or a tooltip. */
export function formatFigure(kind: FieldKind, value: number | undefined, locale: string): string {
  if (value === undefined || Number.isNaN(value)) return NO_FIGURE;
  if (kind === "ratio") return formatter(locale, "percent", PERCENT).format(value);
  if (isMoneyKind(kind)) return formatter(locale, "money", MONEY).format(value);

  return formatter(locale, "whole", WHOLE).format(value);
}

/**
 * A figure on a chart's value axis: short, so the axis stays narrow and never truncates (id "1,3 jt", en "1.3M"). The
 * currency symbol is dropped (the chart's title names what it counts); the tooltip still reads the exact figure.
 */
export function formatFigureTick(kind: FieldKind, value: number, locale: string): string {
  if (kind === "ratio") return formatter(locale, "percentTick", PERCENT_TICK).format(value);

  return formatter(locale, "compact", COMPACT).format(value);
}

/**
 * Whether a stat type's figures are whole numbers (a count, units, Rupiah), so a chart's value axis must never tick
 * between them: a Counts chart of 0 and 1 sale read 0.5 and 1.5. Only a ratio has a fraction.
 */
export function isWholeKind(kind: FieldKind): boolean {
  return kind !== "ratio";
}
