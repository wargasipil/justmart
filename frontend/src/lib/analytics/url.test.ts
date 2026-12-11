import { describe, expect, it } from "vitest";

import { absoluteRange, resolveRange } from "../dateRange";
import { DEFAULT_PAGE_SIZE } from "../pagination";
import { reportDays } from "./period";
import { REPORT_PARAMS, type ReportState, formatRange, formatReportState, parseRange, parseReportState } from "./url";

// The whole report lives in the URL, read forgivingly (CLAUDE.md "Analytics revamp").

const P1 = "0b3c2f6e-7a51-4c1e-9d2a-5f0e8c1b2a01";
const U1 = "1c4d3a7f-8b62-4d2f-8e3b-6a1f9d2c3b02";
const C1 = "2d5e4b80-9c73-4e30-9f4c-7b2a0e3d4c03";
const A1 = "3e6f5c91-ad84-4f41-a05d-8c3b1f4e5d04";
const A2 = "4f706da2-be95-4052-b16e-9d4c205f6e05";

const parse = (search: string) => parseReportState(new URLSearchParams(search));
const roundTrip = (state: ReportState) => parseReportState(formatReportState(state));

function full(): ReportState {
  return {
    groupBy: "product",
    metricIds: ["metrics/sales/items", "metrics/stock/ready"],
    range: resolveRange("90d"),
    product: P1,
    user: U1,
    customer: C1,
    accounts: [A1, A2],
    sort: { by: "field", metricId: "metrics/stock/ready", field: "expiring_value", dir: "asc" },
    page: 3,
    pageSize: 50,
    view: "graph",
  };
}

describe("a report round-trips through its link", () => {
  it("keeps every part: group, metrics, range, filters, sort, page, size, view", () => {
    const state = full();
    const back = roundTrip(state);

    expect({ ...back, range: back.range.preset }).toEqual({ ...state, range: "90d" });
    expect(back.range.fromUnix).toBe(state.range.fromUnix);
  });

  it("keeps a period sort under a time group", () => {
    const state = { ...full(), groupBy: "monthly" as const, metricIds: ["metrics/sales"], sort: { by: "key" as const, dir: "asc" as const } };

    expect(roundTrip(state).sort).toEqual({ by: "key", dir: "asc" });
  });

  it("keeps an absolute range as the days it covers", () => {
    const range = absoluteRange(new Date(2026, 10, 1), new Date(2026, 11, 1));
    const state = { ...full(), range };

    expect(formatReportState(state).get("r")).toBe("2026-11-01..2026-11-30");
    expect(reportDays(roundTrip(state).range)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("leaves the defaults out, so a plain report is a short link", () => {
    const plain = parse("g=daily&m=metrics/sales");

    expect(formatReportState(plain).toString()).toBe("g=daily&m=metrics%2Fsales&r=30d");
    expect(plain.page).toBe(0);
    expect(plain.pageSize).toBe(DEFAULT_PAGE_SIZE);
    expect(plain.view).toBe("table");
  });

  it("is written with REPORT_PARAMS keys only", () => {
    for (const name of formatReportState(full()).keys()) expect(REPORT_PARAMS).toContain(name);
  });
});

describe("a link is read forgivingly", () => {
  it("opens an unknown or missing group as Daily", () => {
    expect(parse("g=warehouse").groupBy).toBe("daily");
    expect(parse("").groupBy).toBe("daily");
  });

  it("opens a group some metric reads, even one only Accounts reads", () => {
    expect(parse("g=account&m=metrics/finance/accounts").groupBy).toBe("account");
  });

  it("drops a metric that is unknown, repeated, or not readable by the group", () => {
    expect(parse("g=daily&m=metrics/gone,metrics/sales,metrics/sales").metricIds).toEqual(["metrics/sales"]);
    // Ready stock cannot be read by cashier; Sales can.
    expect(parse("g=user&m=metrics/stock/ready,metrics/sales").metricIds).toEqual(["metrics/sales"]);
    // Only Accounts is read by account.
    expect(parse("g=account&m=metrics/sales,metrics/finance/accounts").metricIds).toEqual(["metrics/finance/accounts"]);
  });

  it("drops an id that is not a UUID, and keeps the rest", () => {
    const state = parse(`g=daily&m=metrics/sales&user=42&customer=${C1}&product=x&acc=${A1},nope,${A1}`);

    expect(state.user).toBe("");
    expect(state.product).toBe("");
    expect(state.customer).toBe(C1);
    expect(state.accounts).toEqual([A1]);
  });

  it("drops a sort on an unknown field, an unchosen metric, or the period under an id group", () => {
    expect(parse("g=product&m=metrics/sales/items&s=metrics/sales/items:nope:desc").sort).toBeNull();
    expect(parse("g=daily&m=metrics/sales&s=metrics/sales/items:cogs:desc").sort).toBeNull();
    expect(parse("g=product&m=metrics/sales/items&s=key:desc").sort).toBeNull();
    expect(parse("g=product&m=metrics/sales/items&s=metrics/sales/items:cogs:sideways").sort).toBeNull();
    expect(parse("g=product&m=metrics/sales/items&s=metrics/sales/items:cogs:desc:extra").sort).toBeNull();
    expect(parse("g=product&m=metrics/sales/items&s=metrics/sales/items:cogs:desc").sort).toEqual({
      by: "field",
      metricId: "metrics/sales/items",
      field: "cogs",
      dir: "desc",
    });
  });

  it("opens a bad page on the first, a bad size on the default, anything but graph as the table", () => {
    expect(parse("p=-1").page).toBe(0);
    expect(parse("p=two").page).toBe(0);
    expect(parse("p=4").page).toBe(4);
    expect(parse("n=0").pageSize).toBe(DEFAULT_PAGE_SIZE);
    expect(parse("n=201").pageSize).toBe(DEFAULT_PAGE_SIZE); // over the server's page
    expect(parse("n=75").pageSize).toBe(75); // Load more grows the page in steps of 25
    expect(parse("v=pie").view).toBe("table");
  });

  it("opens a bad range on the last 30 days", () => {
    for (const r of ["", "forever", "2026-12-10..2026-12-01", "2026-02-31..2026-03-01", "2026-12-01", "2026-12-01..2026-12-02..2026-12-03"]) {
      expect(parseRange(r).preset).toBe("30d");
    }
    expect(parseRange("thisMonth").preset).toBe("thisMonth");
    expect(reportDays(parseRange("2026-12-01..2026-12-31"))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("writes a quick range by its name, so the link keeps meaning 'the last N days'", () => {
    expect(formatRange(resolveRange("7d"))).toBe("7d");
    expect(formatRange(resolveRange("ytd"))).toBe("ytd");
  });
});
