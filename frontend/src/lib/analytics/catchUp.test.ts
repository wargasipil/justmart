import { describe, expect, it } from "vitest";

import { CATCH_UP_EVERY_MS, CATCH_UP_FOR_MS, catchUpDelay, foldTarget } from "./catchUp";

// The rules are plain arithmetic on unix time: T is any whole second.
const T = 1_797_000_000;
const ms = (sec: number, frac = 0) => sec * 1000 + frac;

describe("foldTarget", () => {
  it("is the second the screen opened when no sale was made here", () => {
    expect(foldTarget({ openedMs: ms(T, 400), saleMs: 0 })).toBe(T);
  });

  it("is the second after a sale made here, whatever fraction of its second it answered in", () => {
    expect(foldTarget({ openedMs: ms(T, 900), saleMs: ms(T, 100) })).toBe(T + 1);
    expect(foldTarget({ openedMs: ms(T + 1, 50), saleMs: ms(T, 999) })).toBe(T + 1);
  });

  it("is the opening's second when the sale made here is older than that", () => {
    expect(foldTarget({ openedMs: ms(T + 120, 300), saleMs: ms(T, 300) })).toBe(T + 120);
  });
});

describe("catchUpDelay", () => {
  const opened = ms(T + 5, 200);

  it("asks again a second later while the answer is older than the opening", () => {
    expect(catchUpDelay(T + 4, { openedMs: opened, saleMs: 0 }, opened + 300)).toBe(CATCH_UP_EVERY_MS);
  });

  it("stops once the answer has reached the opening's second", () => {
    expect(catchUpDelay(T + 5, { openedMs: opened, saleMs: 0 }, opened + 300)).toBe(false);
    expect(catchUpDelay(T + 9, { openedMs: opened, saleMs: 0 }, opened + 300)).toBe(false);
  });

  it("waits for the second after a sale made here, even when the answer is in the second it opened", () => {
    // The till answered at T+5.1, the Dashboard opened at T+5.9. An as-of of T+5 is either the sale still pending
    // (its event made at T+5.0xx) or a current answer within that second: it cannot tell, so it asks again; T+6 is sure.
    const sale = ms(T + 5, 100);
    const c = { openedMs: ms(T + 5, 900), saleMs: sale };
    expect(catchUpDelay(T + 5, c, c.openedMs + 100)).toBe(CATCH_UP_EVERY_MS);
    expect(catchUpDelay(T + 6, c, c.openedMs + 1_100)).toBe(false);
  });

  it("asks nothing before the first answer (the query's own loading covers that)", () => {
    expect(catchUpDelay(undefined, { openedMs: opened, saleMs: 0 }, opened)).toBe(false);
  });

  it("gives up CATCH_UP_FOR_MS after the opening, however far behind the answer is", () => {
    const c = { openedMs: opened, saleMs: 0 };
    expect(catchUpDelay(T - 60, c, opened + CATCH_UP_FOR_MS - 1)).toBe(CATCH_UP_EVERY_MS);
    expect(catchUpDelay(T - 60, c, opened + CATCH_UP_FOR_MS)).toBe(false);
  });

  it("counts the give-up from a sale made here after the opening", () => {
    const sale = opened + 20_000;
    const c = { openedMs: opened, saleMs: sale };
    expect(catchUpDelay(T, c, sale + CATCH_UP_FOR_MS - 1)).toBe(CATCH_UP_EVERY_MS);
    expect(catchUpDelay(T, c, sale + CATCH_UP_FOR_MS)).toBe(false);
  });
});
