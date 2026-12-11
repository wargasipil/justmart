import { describe, expect, it } from "vitest";

import { absoluteRange } from "../dateRange";
import {
  defaultSort,
  effectiveSort,
  rankingMetric,
  reportFilters,
  reportRequest,
  withGroup,
  withMetricAdded,
  withMetricRemoved,
  withSortBy,
} from "./state";
import { type ReportState, parseReportState } from "./url";

const SALES = "metrics/sales";
const ITEMS = "metrics/sales/items";
const READY = "metrics/stock/ready";

const P1 = "0b3c2f6e-7a51-4c1e-9d2a-5f0e8c1b2a01";
const U1 = "1c4d3a7f-8b62-4d2f-8e3b-6a1f9d2c3b02";
const C1 = "2d5e4b80-9c73-4e30-9f4c-7b2a0e3d4c03";

const state = (search: string): ReportState => parseReportState(new URLSearchParams(search));
const ids = (defs: { metricId: string }[]) => defs.map((d) => d.metricId);

describe("a group change", () => {
  it("drops the metrics the new group cannot read, and says which", () => {
    const { state: next, dropped } = withGroup(state(`g=daily&m=${SALES},${READY}&p=3`), "user");

    expect(next.groupBy).toBe("user");
    expect(next.metricIds).toEqual([SALES]);
    expect(ids(dropped)).toEqual([READY]);
    expect(next.page).toBe(0);
  });

  it("keeps every metric the new group can read, and drops none", () => {
    const { state: next, dropped } = withGroup(state(`g=daily&m=${ITEMS},${READY}`), "product");

    expect(next.metricIds).toEqual([ITEMS, READY]);
    expect(dropped).toEqual([]);
  });

  it("drops the sort of a dropped metric, and a period sort when the rows become entities", () => {
    const sortedByStock = state(`g=daily&m=${SALES},${READY}&s=${READY}:units:desc`);
    expect(withGroup(sortedByStock, "user").state.sort).toBeNull();

    const sortedBySales = state(`g=daily&m=${SALES},${READY}&s=${SALES}:profit:asc`);
    expect(withGroup(sortedBySales, "user").state.sort).toEqual({ by: "field", metricId: SALES, field: "profit", dir: "asc" });

    expect(withGroup(state(`g=daily&m=${SALES}&s=key:asc`), "customer").state.sort).toBeNull();
    expect(withGroup(state(`g=daily&m=${SALES}&s=key:asc`), "monthly").state.sort).toEqual({ by: "key", dir: "asc" });
  });
});

describe("adding a metric", () => {
  it("clears the filters it cannot use, and says which", () => {
    const before = state(`g=user&m=${SALES}&customer=${C1}&user=${U1}`);
    const { state: next, droppedFilters } = withMetricAdded(before, ITEMS);

    expect(next.metricIds).toEqual([SALES, ITEMS]);
    expect(droppedFilters).toEqual(["customer"]); // Product sales has no customer
    expect(next.customer).toBe("");
    expect(next.user).toBe(U1); // both metrics support the cashier filter
  });

  it("clears nothing when no filter is set", () => {
    expect(withMetricAdded(state(`g=product&m=${ITEMS}`), READY).droppedFilters).toEqual([]);
  });

  it("changes nothing for a metric the group cannot read, an unknown one, or one already chosen", () => {
    const before = state(`g=user&m=${SALES}&customer=${C1}`);

    expect(withMetricAdded(before, READY).state).toBe(before);
    expect(withMetricAdded(before, "metrics/gone").state).toBe(before);
    expect(withMetricAdded(before, SALES).state).toBe(before);
  });
});

describe("removing a metric", () => {
  it("takes its sort with it, and keeps another metric's", () => {
    const sorted = state(`g=product&m=${ITEMS},${READY}&s=${READY}:value:desc&p=2`);

    expect(withMetricRemoved(sorted, READY)).toMatchObject({ metricIds: [ITEMS], sort: null, page: 0 });
    expect(withMetricRemoved(sorted, ITEMS).sort).toEqual({ by: "field", metricId: READY, field: "value", dir: "desc" });
  });
});

describe("the sort", () => {
  it("defaults to newest period first under a time group", () => {
    expect(defaultSort("weekly", [SALES])).toEqual({ by: "key", dir: "desc" });
  });

  it("defaults to the first chosen metric's first sortable field, largest first, under an id group", () => {
    expect(defaultSort("product", [READY, ITEMS])).toEqual({ by: "field", metricId: READY, field: "units", dir: "desc" });
    expect(defaultSort("product", [])).toBeNull();
  });

  it("names the metric that decides the rows only when a figure ranks them", () => {
    expect(rankingMetric(state(`g=product&m=${ITEMS},${READY}`))?.metricId).toBe(ITEMS);
    expect(rankingMetric(state(`g=daily&m=${SALES}`))).toBeUndefined();
  });

  it("flips a header's direction when it already sorts the table, descending first otherwise", () => {
    const s0 = state(`g=product&m=${ITEMS}`);
    const s1 = withSortBy(s0, ITEMS, "item_revenue"); // the default sort is item_revenue desc → flip
    expect(effectiveSort(s1)).toEqual({ by: "field", metricId: ITEMS, field: "item_revenue", dir: "asc" });

    const s2 = withSortBy(s1, ITEMS, "qty_sold");
    expect(effectiveSort(s2)).toEqual({ by: "field", metricId: ITEMS, field: "qty_sold", dir: "desc" });

    // Not a chosen metric's field: nothing changes.
    expect(withSortBy(s2, READY, "units")).toBe(s2);
  });
});

describe("what the report asks", () => {
  const nov = absoluteRange(new Date(2026, 10, 1), new Date(2026, 11, 1));

  it("sends only the filters every chosen metric shares, over local days", () => {
    const s = { ...state(`g=user&m=${SALES},${ITEMS}&user=${U1}&customer=${C1}&product=${P1}`), range: nov };

    // customer: Sales only; product: Product sales only. The cashier is shared.
    expect(reportFilters(s)).toEqual({ from: "2026-11-01", to: "2026-11-30", user: U1 });
  });

  it("asks the headline without sort or page, and the rows with both", () => {
    const s = { ...state(`g=product&m=${ITEMS}&p=2&n=50`), range: nov };
    const req = reportRequest(s);

    expect(req.notAsked).toBeUndefined();
    if (req.notAsked) return;
    expect(req.scope).toEqual({ groupBy: "product", metricIds: [ITEMS], filters: { from: "2026-11-01", to: "2026-11-30" } });
    expect(req.rows).toMatchObject({
      sort: { by: "field", metricId: ITEMS, field: "item_revenue", dir: "desc" },
      page: 2,
      pageSize: 50,
    });
  });

  it("asks nothing with no metric, or over a range longer than a year", () => {
    expect(reportRequest(state("g=daily")).notAsked).toBe("noMetric");

    const tooLong = { ...state(`g=daily&m=${SALES}`), range: absoluteRange(new Date(2025, 0, 1), new Date(2026, 0, 3)) };
    expect(reportRequest(tooLong).notAsked).toBe("rangeTooLong");
  });
});
