import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";

import { checkPay, parseRate, rateInput, statusWords, taxStatus } from "./model";
import id from "./texts.id.json";

// t reads the screen's Indonesian texts like i18next does ({{var}}).
const t = ((key: string, vars: Record<string, unknown> = {}) => {
  let node: unknown = id;
  for (const p of key.replace(/^v2\.tax\./, "").split(".")) node = (node as Record<string, unknown> | undefined)?.[p];
  if (typeof node !== "string") return key;
  return node.replace(/\{\{(\w+)\}\}/g, (_, v: string) => String(vars[v] ?? ""));
}) as unknown as TFunction;

const month = (tax: bigint, outstanding: bigint) => ({ tax, outstanding, payDue: "2027-01-15" });

describe("taxStatus", () => {
  it("calls a month with nothing left to pay Lunas @RPT-25", () => {
    const s = taxStatus(month(50_000n, 0n), "2027-03-01");
    expect(s).toEqual({ kind: "paid" });
    expect(statusWords(s, t, "id").label).toBe("Lunas");
  });

  it("gives the pay-by day while a month is owed and not yet due @RPT-25", () => {
    const before = taxStatus(month(50_000n, 50_000n), "2027-01-10");
    expect(before).toEqual({ kind: "due", due: "2027-01-15" });
    expect(statusWords(before, t, "id").label).toBe("Belum jatuh tempo (bayar paling lambat 15 Jan)");
    // The pay-by day itself is still in time.
    expect(taxStatus(month(50_000n, 20_000n), "2027-01-15").kind).toBe("due");
  });

  it("calls a month still owed after the pay-by day Lewat tempo @RPT-25", () => {
    const s = taxStatus(month(50_000n, 20_000n), "2027-01-16");
    expect(s).toEqual({ kind: "late", due: "2027-01-15" });
    expect(statusWords(s, t, "id")).toEqual({ label: "Lewat tempo", tone: "danger" });
  });

  it("calls a month without tax Nihil", () => {
    expect(statusWords(taxStatus(month(0n, 0n), "2027-01-01"), t, "id").label).toBe("Nihil");
  });
});

describe("tax forms", () => {
  it("reads a rate typed as a percentage", () => {
    expect(parseRate("0,5")).toBe(50);
    expect(parseRate("0.5%")).toBe(50);
    expect(parseRate("1")).toBe(100);
    expect(parseRate("0")).toBeNull();
    expect(parseRate("abc")).toBeNull();
    expect(parseRate("101")).toBeNull();
    expect(rateInput(50, "id")).toBe("0,5");
    expect(rateInput(50, "en")).toBe("0.5");
  });

  it("holds a payment to what is still owed", () => {
    expect(checkPay({ account: "a1", amount: 20_000, day: "2027-01-10" }, 20_000)).toEqual({});
    expect(checkPay({ account: null, amount: 30_000, day: null }, 20_000)).toEqual({
      account: { key: "accountRequired" },
      amount: { key: "overpaid", vars: { max: 20_000 } },
      day: { key: "dayRequired" },
    });
    expect(checkPay({ account: "a1", amount: 0, day: "2027-01-10" }, 20_000).amount).toEqual({ key: "amountRequired" });
  });
});
