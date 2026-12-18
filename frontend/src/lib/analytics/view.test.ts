import { describe, expect, it } from "vitest";

import { metricById } from "./catalogue";
import {
  MAX_SERIES,
  chartPlan,
  columnId,
  graphKeys,
  headlineColumns,
  periodLabel,
  positionDay,
  positionMoment,
  reportColumns,
  sortChoices,
} from "./view";

const SALES = metricById("metrics/sales")!;
const ITEMS = metricById("metrics/sales/items")!;
const READY = metricById("metrics/stock/ready")!;

const ids = (columns: { id: string }[]) => columns.map((c) => c.id);
const weekOf = (day: string) => `week of ${day}`;

describe("the table's columns", () => {
  it("are every field of every chosen metric, metric by metric, in proto order", () => {
    expect(ids(reportColumns([ITEMS, READY]))).toEqual([
      "metrics/sales/items|item_revenue",
      "metrics/sales/items|cogs",
      "metrics/sales/items|gross_profit",
      "metrics/sales/items|qty_sold",
      "metrics/stock/ready|units",
      "metrics/stock/ready|value",
      "metrics/stock/ready|ongoing",
      "metrics/stock/ready|expiring_units",
      "metrics/stock/ready|expiring_value",
    ]);
  });

  it("tell two metrics' fields of the same name apart", () => {
    const cogs = reportColumns([SALES, ITEMS]).filter((c) => c.field.name === "cogs");

    expect(ids(cogs)).toEqual([columnId(SALES.metricId, "cogs"), columnId(ITEMS.metricId, "cogs")]);
  });
});

describe("the headline", () => {
  it("leads with the sorted field", () => {
    const tiles = headlineColumns([SALES, READY], { by: "field", metricId: READY.metricId, field: "value", dir: "desc" });

    expect(tiles[0]!.id).toBe("metrics/stock/ready|value");
    expect(tiles).toHaveLength(SALES.fields.length + READY.fields.length);
    expect(ids(tiles.slice(1, 3))).toEqual(["metrics/sales|revenue", "metrics/sales|cogs"]);
  });

  it("keeps the column order when sorted by the period or not at all", () => {
    expect(ids(headlineColumns([SALES], { by: "key", dir: "desc" }))).toEqual(ids(reportColumns([SALES])));
    expect(ids(headlineColumns([SALES], null))).toEqual(ids(reportColumns([SALES])));
  });
});

describe("the graph plan", () => {
  it("draws one chart per stat type, in the order the columns show each", () => {
    const plan = chartPlan([ITEMS, READY]);

    expect(plan.map((c) => c.kind)).toEqual(["money", "count", "unitsPosition", "position"]);
    expect(plan.map((c) => c.series.length)).toEqual([3, 1, 3, 2]);
  });

  it("splits a stat type beyond four series and never repeats a colour inside a chart", () => {
    const plan = chartPlan([SALES, ITEMS]);
    const money = plan.filter((c) => c.kind === "money");

    // Sales has six money fields (service_charge since card R3) and Product
    // sales three: nine, in charts of four, four and one.
    expect(money.map((c) => c.series.length)).toEqual([MAX_SERIES, MAX_SERIES, 1]);
    expect(money.map((c) => [c.part, c.parts])).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    expect(money.map((c) => c.id)).toEqual(["money-1", "money-2", "money-3"]);
    for (const chart of plan) expect(chart.series.map((s) => s.colorIndex)).toEqual(chart.series.map((_, i) => i));
  });

  it("puts revenue first, in colour slot 0", () => {
    const plan = chartPlan([SALES, ITEMS]);
    const first = plan[0]!.series.map((s) => s.column.id);

    expect(first.slice(0, 2)).toEqual(["metrics/sales|revenue", "metrics/sales/items|item_revenue"]);
    expect(plan[0]!.series[0]!.colorIndex).toBe(0);
  });

  it("draws nothing for no metric", () => {
    expect(chartPlan([])).toEqual([]);
  });
});

describe("the graph's rows", () => {
  it("run oldest first for a period, whatever the table's order", () => {
    expect(graphKeys("daily", ["2026-12-03", "2026-12-01", "2026-12-02"])).toEqual(["2026-12-01", "2026-12-02", "2026-12-03"]);
  });

  it("keep the table's ranking for an entity", () => {
    expect(graphKeys("product", ["b", "a", "c"])).toEqual(["b", "a", "c"]);
  });
});

describe("a period's name", () => {
  it("names a day, a week, a month and a year", () => {
    expect(periodLabel("daily", "2026-12-09", "en", weekOf)).toBe("Dec 9, 2026");
    expect(periodLabel("weekly", "2026-12-07", "en", weekOf)).toBe("week of Dec 7, 2026");
    expect(periodLabel("monthly", "2026-12-01", "en", weekOf)).toBe("Dec 2026");
    expect(periodLabel("yearly", "2026-01-01", "en", weekOf)).toBe("2026");
  });

  it("never hands an id to a date formatter", () => {
    const id = "0b3c2f6e-7a51-4c1e-9d2a-5f0e8c1b2a01";

    expect(periodLabel("daily", id, "en", weekOf)).toBe(id);
  });
});

describe("a position's day", () => {
  it("is the range's end, never later than today", () => {
    expect(positionDay("2026-11-30", "2026-12-09")).toBe("2026-11-30");
    expect(positionDay("2026-12-31", "2026-12-09")).toBe("2026-12-09");
  });

  it("is the range's start for an opening balance, and what today closes on when the range starts later", () => {
    expect(positionMoment("opening_balance", "2026-11-01", "2026-11-30", "2026-12-09")).toEqual({ at: "start", day: "2026-11-01" });
    expect(positionMoment("opening_balance", "2026-12-20", "2026-12-31", "2026-12-09")).toEqual({ at: "close", day: "2026-12-09" });
    expect(positionMoment("closing_balance", "2026-11-01", "2026-12-31", "2026-12-09")).toEqual({ at: "close", day: "2026-12-09" });
    expect(positionMoment("units", "2026-11-01", "2026-11-30", "2026-12-09")).toEqual({ at: "close", day: "2026-11-30" });
  });
});

describe("the phone's sort choices", () => {
  it("offer the period first for a time group, then every sortable field both ways", () => {
    const choices = sortChoices("daily", [SALES]);

    expect(choices.slice(0, 2)).toEqual([
      { by: "key", dir: "desc" },
      { by: "key", dir: "asc" },
    ]);
    expect(choices).toHaveLength(2 + SALES.fields.filter((f) => f.canSort).length * 2);
  });

  it("offer no period for an entity group", () => {
    expect(sortChoices("product", [ITEMS]).every((s) => s.by === "field")).toBe(true);
  });
});
