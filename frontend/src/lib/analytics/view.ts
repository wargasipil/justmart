// WHAT THE REPORT DRAWS, derived from what it holds (CLAUDE.md "Analytics revamp"): the table's columns, the headline's
// tiles, the graph's charts and the phone's sort choices. Pure functions, so the page, the stories and the unit tests
// all read the same layout:
//
//   columns    every field of every chosen metric, grouped under its metric, in the order the metrics were chosen
//   headline   one tile per column, the sorted field's first
//   graph      a time group oldest first (a line read right to left reads as the opposite trend); an id group in the
//              table's order, its ranking. ONE CHART PER STAT TYPE, at most MAX_SERIES series each, split beyond; a
//              revenue field leads its chart, so it takes colour slot 0 (blue) as it does everywhere else.

import { type FieldKind, type MetricDef, type MetricField, type TableGroup, type TimeGroup, isTimeGroup } from "./catalogue";
import { DAY_RE } from "./period";
import type { ReportSort, SortDirection } from "./provider";

/** One figure column: a field of a chosen metric. */
export interface ReportColumn {
  def: MetricDef;
  field: MetricField;
  /** `<metricId>|<field>`: unique across the table (two metrics may both have a `cogs`). */
  id: string;
}

export function columnId(metricId: string, field: string): string {
  return `${metricId}|${field}`;
}

/** Every column, metric by metric, each metric's fields in its proto order. */
export function reportColumns(defs: readonly MetricDef[]): ReportColumn[] {
  return defs.flatMap((def) => def.fields.map((field) => ({ def, field, id: columnId(def.metricId, field.name) })));
}

/** Whether a column is the one the table is sorted by. */
export function isSortedColumn(column: ReportColumn, sort: ReportSort | null): boolean {
  return sort?.by === "field" && sort.metricId === column.def.metricId && sort.field === column.field.name;
}

/** The headline's tiles: every column, the sorted field's first (it is what the rows are ranked by). */
export function headlineColumns(defs: readonly MetricDef[], sort: ReportSort | null): ReportColumn[] {
  const columns = reportColumns(defs);
  const lead = columns.findIndex((c) => isSortedColumn(c, sort));
  if (lead <= 0) return columns;

  return [columns[lead]!, ...columns.slice(0, lead), ...columns.slice(lead + 1)];
}

// ── the graph ───────────────────────────────────────────────────────────────────────────────────

/** At most this many series share a chart: CHART_SERIES has four colours, and a fifth is not a generated hue. */
export const MAX_SERIES = 4;

/** The fields that are revenue: each leads its chart, so revenue reads blue (colour slot 0) on every surface. */
export const REVENUE_FIELDS: readonly string[] = ["revenue", "item_revenue"];

export interface ChartSeries {
  column: ReportColumn;
  /** Its slot in CHART_SERIES: its place in this chart, revenue first. */
  colorIndex: number;
}

export interface ChartSpec {
  /** Unique across the plan: `<kind>` or `<kind>-<part>`. */
  id: string;
  kind: FieldKind;
  /** 1-based; `parts` > 1 when a stat type has more than MAX_SERIES fields and is split. */
  part: number;
  parts: number;
  series: ChartSeries[];
}

/** One chart per stat type, in the order the table's columns first show each type; split beyond MAX_SERIES. */
export function chartPlan(defs: readonly MetricDef[]): ChartSpec[] {
  const columns = reportColumns(defs);
  const kinds = [...new Set(columns.map((c) => c.field.kind))];

  return kinds.flatMap((kind) => {
    const ofKind = columns.filter((c) => c.field.kind === kind);
    const ordered = [
      ...ofKind.filter((c) => REVENUE_FIELDS.includes(c.field.name)),
      ...ofKind.filter((c) => !REVENUE_FIELDS.includes(c.field.name)),
    ];

    const parts = Math.ceil(ordered.length / MAX_SERIES);
    return Array.from({ length: parts }, (_, i) => ({
      id: parts > 1 ? `${kind}-${i + 1}` : kind,
      kind,
      part: i + 1,
      parts,
      series: ordered.slice(i * MAX_SERIES, (i + 1) * MAX_SERIES).map((column, colorIndex) => ({ column, colorIndex })),
    }));
  });
}

/** The rows as the graph draws them: a time group oldest first, an id group in the table's order. */
export function graphKeys(group: TableGroup, keys: readonly string[]): string[] {
  return isTimeGroup(group) ? [...keys].sort() : [...keys];
}

// ── labels ──────────────────────────────────────────────────────────────────────────────────────

const dateFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(locale: string, name: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${name}`;
  let fmt = dateFormats.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale || "id", opts);
    dateFormats.set(key, fmt);
  }

  return fmt;
}

/** A calendar day as the app writes a date (`9 Des 2026`), read as a LOCAL day: a day carries no zone. */
export function formatDay(day: string, locale: string): string {
  const [y, m, d] = day.split("-").map(Number);

  return dateFormat(locale, "day", { dateStyle: "medium" }).format(new Date(y!, m! - 1, d!));
}

/**
 * A period row's name, from its key (the period's first day): a day, the week it starts (`weekOf` words it), a month,
 * a year. A key that is not a day (an id group's row, still on screen while a time group loads) is returned as is,
 * never handed to a date formatter.
 */
export function periodLabel(group: TimeGroup, key: string, locale: string, weekOf: (day: string) => string): string {
  if (!DAY_RE.test(key)) return key;
  if (group === "yearly") return key.slice(0, 4);
  if (group === "monthly") {
    const [y, m] = key.split("-").map(Number);
    return dateFormat(locale, "month", { month: "short", year: "numeric" }).format(new Date(y!, m! - 1, 1));
  }

  const day = formatDay(key, locale);
  return group === "weekly" ? weekOf(day) : day;
}

/** The day a position headline stands on: the range's last day, never later than today (the server's rule). */
export function positionDay(to: string, today: string): string {
  return to < today ? to : today;
}

/**
 * The positions read at the START of the range rather than at its close: an opening balance (Accounts). Every other
 * position stands at the close of the range's last day.
 */
export const OPENING_FIELDS: readonly string[] = ["opening_balance"];

/** When a headline position stands: at the start of a day, or at the close of one. */
export interface PositionMoment {
  at: "start" | "close";
  day: string;
}

/**
 * When a headline position stands. An opening stands at the start of the range's first day; any other position at
 * the close of its last. Neither is read past today: an opening of a range that starts after today is what today
 * closes on.
 */
export function positionMoment(field: string, from: string, to: string, today: string): PositionMoment {
  if (OPENING_FIELDS.includes(field)) {
    return from <= today ? { at: "start", day: from } : { at: "close", day: today };
  }

  return { at: "close", day: positionDay(to, today) };
}

// ── the phone's sort ────────────────────────────────────────────────────────────────────────────

/** A phone has no headings to tap: the sort is a select of every way the table can be read. */
export function sortChoices(group: TableGroup, defs: readonly MetricDef[]): ReportSort[] {
  const dirs: SortDirection[] = ["desc", "asc"];
  const byKey: ReportSort[] = isTimeGroup(group) ? dirs.map((dir) => ({ by: "key", dir })) : [];
  const byField = reportColumns(defs)
    .filter((c) => c.field.canSort)
    .flatMap((c) => dirs.map((dir): ReportSort => ({ by: "field", metricId: c.def.metricId, field: c.field.name, dir })));

  return [...byKey, ...byField];
}
