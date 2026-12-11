import { describe, expect, it } from "vitest";

import {
  DEFAULT_REPORT_PARAMS,
  type ReportStore,
  carriesReport,
  defaultReportParams,
  forgetReport,
  isDefaultReport,
  loadRemembered,
  openingParams,
  rememberReport,
  rememberedKey,
} from "./remembered";
import { REPORT_PARAMS, parseReportState } from "./url";

// The last report is remembered per user on this device; a bare /analytics opens it, else the default.

function memoryStore(): ReportStore & { data: Map<string, string> } {
  const data = new Map<string, string>();

  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

/** Storage that throws on every call: a locked-down browser profile. */
const refusing: ReportStore = {
  getItem: () => {
    throw new Error("denied");
  },
  setItem: () => {
    throw new Error("denied");
  },
  removeItem: () => {
    throw new Error("denied");
  },
};

const KEY = rememberedKey("u-1");
const bare = () => new URLSearchParams();
const state = (search: string) => parseReportState(new URLSearchParams(search));

describe("the default report", () => {
  it("is Sales by day over the last 30 days", () => {
    expect(defaultReportParams().toString()).toBe(DEFAULT_REPORT_PARAMS);
    expect(DEFAULT_REPORT_PARAMS).toBe("g=daily&m=metrics%2Fsales&r=30d");
  });

  it("is the default on any page, and not with anything changed", () => {
    expect(isDefaultReport(state("g=daily&m=metrics/sales&p=3"))).toBe(true);
    expect(isDefaultReport(state("g=daily&m=metrics/sales&v=graph"))).toBe(false);
    expect(isDefaultReport(state("g=weekly&m=metrics/sales"))).toBe(false);
  });
});

describe("a link", () => {
  it("is bare only with none of the report's keys", () => {
    expect(carriesReport(bare())).toBe(false);
    expect(carriesReport(new URLSearchParams("utm=x"))).toBe(false);
    for (const name of REPORT_PARAMS) expect(carriesReport(new URLSearchParams({ [name]: "x" }))).toBe(true);
  });

  it("carrying a report opens exactly that report, whatever is remembered", () => {
    const store = memoryStore();
    store.setItem(KEY, "g=product&m=metrics%2Fsales%2Fitems&r=7d");

    expect(openingParams(new URLSearchParams("g=user"), KEY, store)).toBeNull();
  });
});

describe("a bare link opens", () => {
  it("on the remembered report, on its first page", () => {
    const store = memoryStore();
    store.setItem(KEY, "g=product&m=metrics%2Fsales%2Fitems&r=7d&v=graph&p=4");

    expect(openingParams(bare(), KEY, store)?.toString()).toBe("g=product&m=metrics%2Fsales%2Fitems&r=7d&v=graph");
  });

  it("on the default when nothing is remembered, or the storage refuses", () => {
    expect(openingParams(bare(), KEY, memoryStore())?.toString()).toBe(DEFAULT_REPORT_PARAMS);
    expect(openingParams(bare(), KEY, refusing)?.toString()).toBe(DEFAULT_REPORT_PARAMS);
    expect(openingParams(bare(), KEY, null)?.toString()).toBe(DEFAULT_REPORT_PARAMS);
  });

  it("with a metric that no longer exists dropped, as a link drops it", () => {
    const store = memoryStore();
    store.setItem(KEY, "g=daily&m=metrics%2Fgone,metrics%2Fsales&r=7d");

    expect(openingParams(bare(), KEY, store)?.get("m")).toBe("metrics/sales");
  });
});

describe("remembering", () => {
  it("stores a custom report, without its page", () => {
    const store = memoryStore();
    rememberReport(KEY, state("g=weekly&m=metrics/sales,metrics/stock/ready&r=7d&p=3"), store);

    expect(store.data.get(KEY)).toBe("g=weekly&m=metrics%2Fsales%2Cmetrics%2Fstock%2Fready&r=7d");
    expect(loadRemembered(KEY, store)?.metricIds).toEqual(["metrics/sales", "metrics/stock/ready"]);
  });

  it("stores nothing for the default, and forgets what was stored", () => {
    const store = memoryStore();
    rememberReport(KEY, state("g=weekly&m=metrics/sales"), store);
    expect(store.data.has(KEY)).toBe(true);

    rememberReport(KEY, state(DEFAULT_REPORT_PARAMS), store);
    expect(store.data.has(KEY)).toBe(false);
  });

  it("keeps each user's report apart", () => {
    const store = memoryStore();
    rememberReport(rememberedKey("u-1"), state("g=weekly&m=metrics/sales"), store);
    rememberReport(rememberedKey("u-2"), state("g=product&m=metrics/stock/ready"), store);

    expect(loadRemembered(rememberedKey("u-1"), store)?.groupBy).toBe("weekly");
    expect(loadRemembered(rememberedKey("u-2"), store)?.groupBy).toBe("product");
    expect(rememberedKey("u-1")).toBe("justmart_analytics_report_v1:u-1");
  });

  it("forgets on Reset", () => {
    const store = memoryStore();
    rememberReport(KEY, state("g=weekly&m=metrics/sales"), store);
    forgetReport(KEY, store);

    expect(openingParams(bare(), KEY, store)?.toString()).toBe(DEFAULT_REPORT_PARAMS);
  });

  it("never throws when the storage refuses", () => {
    expect(() => rememberReport(KEY, state("g=weekly&m=metrics/sales"), refusing)).not.toThrow();
    expect(() => forgetReport(KEY, refusing)).not.toThrow();
    expect(loadRemembered(KEY, refusing)).toBeNull();
  });
});
