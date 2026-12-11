import { describe, expect, it } from "vitest";

import { metricById } from "./catalogue";
import { LEGACY_DAILY_ALIASES, LEGACY_REPORTS, type LegacyPage, legacyReportLink } from "./legacy";
import { carriesReport } from "./remembered";
import { effectiveSort, reportRequest } from "./state";
import { parseReportState } from "./url";

// The old analytics pages' links open the composed report asking the same question (CLAUDE.md "Analytics").

const open = (page: LegacyPage) => {
  const link = legacyReportLink(page);
  const [path, query] = link.split("?");

  return { path, params: new URLSearchParams(query), state: parseReportState(new URLSearchParams(query)) };
};

describe("an old analytics page's link", () => {
  it.each([
    ["daily", "daily", ["metrics/sales", "metrics/stock/ready"]],
    ["product", "product", ["metrics/sales/items", "metrics/stock/ready"]],
    ["user", "user", ["metrics/sales"]],
  ] as const)("/analytics/%s opens the %s report with its columns' metrics", (page, group, metrics) => {
    const { path, state } = open(page);

    expect(path).toBe("/analytics");
    expect(state.groupBy).toBe(group);
    expect(state.metricIds).toEqual(metrics);
    expect(state.range.preset).toBe("30d");
  });

  it("names only metrics the catalogue serves and the group reads: the forgiving read drops none of them", () => {
    for (const page of Object.keys(LEGACY_REPORTS) as LegacyPage[]) {
      const raw = new URLSearchParams(LEGACY_REPORTS[page]);
      const named = (raw.get("m") ?? "").split(",");
      const { state } = open(page);

      for (const id of named) expect(metricById(id), `${page}: ${id}`).toBeDefined();
      expect(state.metricIds, page).toEqual(named);
    }
  });

  it("carries a report, so it opens that report and not the user's remembered one", () => {
    for (const page of Object.keys(LEGACY_REPORTS) as LegacyPage[]) expect(carriesReport(open(page).params), page).toBe(true);
  });

  it("is asked: a sort exists for every group, and the range is short enough", () => {
    for (const page of Object.keys(LEGACY_REPORTS) as LegacyPage[]) {
      const { state } = open(page);

      expect(effectiveSort(state), page).not.toBeNull();
      expect(reportRequest(state).notAsked, page).toBeUndefined();
    }
  });

  it("reads day rows newest first, as /analytics/daily did", () => {
    expect(effectiveSort(open("daily").state)).toEqual({ by: "key", dir: "desc" });
  });

  it("is written in the page's own link form (the encoded metric list, no default page or view)", () => {
    expect(legacyReportLink("user")).toBe("/analytics?g=user&m=metrics%2Fsales&r=30d");
  });

  it("keeps the five older Daily paths", () => {
    expect([...LEGACY_DAILY_ALIASES]).toEqual(["sales", "margins", "operations", "profitability", "inventory"]);
  });
});
