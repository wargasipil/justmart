import { describe, expect, it } from "vitest";

import { EntryKind } from "./model";
import {
  cashCountLines,
  checkRequest,
  COIN_LINE,
  countLine,
  countOf,
  countTotal,
  type CauseTxn,
  difference,
  effectOf,
  likelyCauses,
  linesTotal,
  readCount,
  remaining,
} from "./reconcile";
import { statementMoment, unixAt } from "./time";

const txn = (id: string, at: number, amount: number, kind: EntryKind): CauseTxn => ({
  id,
  occurredAt: BigInt(at),
  amount: BigInt(amount),
  kind,
  note: "",
  saleNo: "",
  poNo: "",
  otherAccountName: "",
});

describe("difference and remaining", () => {
  it("is the bank minus the app", () => {
    expect(difference(985_000, 1_000_000)).toBe(-15_000);
    expect(difference(1_000_000, 1_000_000)).toBe(0);
  });

  it("takes off what the ticked causes explain", () => {
    const deposit = { id: "t", kind: "inTransit" as const, amount: 500_000, txn: txn("d", 0, 500_000, EntryKind.TRANSFER) };
    expect(effectOf(deposit)).toBe(-500_000);
    expect(remaining(-500_000, [deposit])).toBe(0);
    expect(remaining(-520_000, [deposit])).toBe(-20_000);
  });
});

describe("likelyCauses", () => {
  const day = { year: 2026, month: 12, day: 13 };
  const at = unixAt(day, 23, 59, 59);
  // newest first, as the server lists them
  const ledger = [
    txn("late", unixAt(day, 21, 30), 1_200_000, EntryKind.TRANSFER),
    txn("y", unixAt({ ...day, day: 12 }, 10), -2_000_000, EntryKind.SUPPLIER_PAYMENT),
    txn("adj", unixAt({ ...day, day: 12 }, 9), -5_000, EntryKind.ADJUSTMENT),
    txn("old", unixAt({ ...day, day: 5 }, 10), 300_000, EntryKind.SALE),
    txn("open", unixAt({ year: 2026, month: 11, day: 1 }), 5_000_000, EntryKind.OPENING_BALANCE),
  ];

  it("lists the last two days' movements, never an earlier difference or the opening", () => {
    expect(likelyCauses(ledger, day, at, -15_000).map((c) => c.id)).toEqual(["transit-late", "transit-y"]);
  });

  it("puts a movement that explains the whole difference first", () => {
    expect(likelyCauses(ledger, day, at, 2_000_000)[0]!.id).toBe("transit-y");
  });

  it("ignores movements after the moment and returns nothing when it matches", () => {
    const early = unixAt(day, 12);
    expect(likelyCauses(ledger, day, early, -1).some((c) => c.id === "transit-late")).toBe(false);
    expect(likelyCauses(ledger, day, at, 0)).toEqual([]);
  });
});

describe("cash count", () => {
  it("adds the notes and the coins @FIN-25", () => {
    expect(countTotal({ 100000: 3, 5000: 2, 1000: 1 }, 1_500)).toBe(312_500);
    expect(countTotal({}, null)).toBe(0);
  });

  it("reads a typed count", () => {
    expect(readCount("")).toBe(0);
    expect(readCount("12")).toBe(12);
    expect(readCount("1a2")).toBe(12);
    expect(readCount("12345678")).toBe(123456);
  });

  it("words the count for the note, only the notes counted", () => {
    expect(countLine({ 100000: 3, 50000: 0, 2000: 4 }, 1_500, "koin")).toBe("100000×3, 2000×4, koin 1500");
    expect(countLine({}, null, "koin")).toBe("");
  });

  it("sends the count per note, the coins as one line, summing to the total @FIN-25", () => {
    const counts = { 100000: 3, 5000: 2, 1000: 1 } as const;
    const lines = cashCountLines(counts, 1_500);
    expect(lines).toEqual([
      { denomination: 100000, count: 3 },
      { denomination: 5000, count: 2 },
      { denomination: 1000, count: 1 },
      { denomination: COIN_LINE, count: 1_500 },
    ]);
    expect(linesTotal(lines)).toBe(countTotal(counts, 1_500));
    expect(cashCountLines({}, null)).toEqual([]);
  });

  it("reads a saved count back", () => {
    expect(countOf(cashCountLines({ 50000: 2 }, 700))).toEqual({ counts: { 50000: 2 }, coins: 700 });
  });
});

describe("checkRequest", () => {
  const today = { year: 2026, month: 12, day: 15 };
  const past = { year: 2026, month: 12, day: 10 };
  const end = unixAt(past, 23, 59, 59);

  it("takes a check of today now, an earlier statement at the end of its day", () => {
    expect(checkRequest({ day: today, today, endOfDay: 1, actual: 5, book: true, note: " x " }).statementAt).toBe(0);
    const r = checkRequest({ day: past, today, endOfDay: end, actual: 985_000, book: true, note: " biaya admin " });
    expect(r).toEqual({ statementAt: end, actualBalance: 985_000, recordOnly: false, cashCount: [], note: "biaya admin" });
    expect(statementMoment(past, new Date(2026, 11, 15, 9))).toBe(end);
  });

  it("only notes the difference unless it is booked", () => {
    expect(checkRequest({ day: past, today, endOfDay: end, actual: 1, book: false, note: "" }).recordOnly).toBe(true);
  });

  it("sends a cash count with its lines and lets the server add them up @FIN-25", () => {
    const count = cashCountLines({ 100000: 2 }, 500);
    const r = checkRequest({ day: today, today, endOfDay: 0, actual: 200_500, book: false, note: "", count });
    expect(r.cashCount).toEqual(count);
    expect(r.actualBalance).toBe(0);
    expect(linesTotal(r.cashCount)).toBe(200_500);
  });
});
