import { describe, expect, it } from "vitest";

import { CATCH_UP_EVERY_MS, CATCH_UP_FOR_MS, catchUpDelay, foldTarget } from "./catchUp";

describe("catching up with the fold", () => {
  const opened = 1_000_000_500; // ms

  it("reads again each second while the figures are older than the moment the dashboard opened @DASH-9", () => {
    const c = { openedMs: opened, saleMs: 0 };
    expect(foldTarget(c)).toBe(1_000_000);
    // as of a second before the opening: ask again
    expect(catchUpDelay(999_999, c, opened + 100)).toBe(CATCH_UP_EVERY_MS);
    // caught up: stop
    expect(catchUpDelay(1_000_000, c, opened + 100)).toBe(false);
    // no answer yet: the query's own loading covers it
    expect(catchUpDelay(undefined, c, opened + 100)).toBe(false);
    // never for ever
    expect(catchUpDelay(999_999, c, opened + CATCH_UP_FOR_MS)).toBe(false);
  });
});
