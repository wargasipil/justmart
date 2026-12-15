import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import {
  differences,
  diffOf,
  dispositionChoices,
  dispositionProblem,
  findLine,
  finishBlockers,
  isDraftConflict,
  isoDay,
  isReadOnly,
  type LineLike,
  progressOf,
  readCount,
  rowsOf,
  stateOf,
  statusBadge,
} from "./count";

const line = (id: string, expected: number, counted: number | null, more: Partial<LineLike> = {}): LineLike => ({
  id,
  productName: `P ${id}`,
  productSku: `SKU-${id}`,
  batchNumber: `B-${id}`,
  expectedQty: expected,
  counted: counted !== null,
  countedQty: counted ?? 0,
  disposition: "ADJUSTMENT",
  writeOffKind: "",
  ...more,
});

describe("opname lines", () => {
  it("a line is not counted, matching (Cocok) or a difference, with the live variance @OPNAME-1", () => {
    expect(diffOf(line("a", 10, null))).toBeNull();
    expect(stateOf(line("a", 10, null))).toBe("todo");
    expect(diffOf(line("a", 10, 10))).toBe(0);
    expect(stateOf(line("a", 10, 10))).toBe("match");
    expect(diffOf(line("a", 10, 8))).toBe(-2);
    expect(stateOf(line("a", 10, 8))).toBe("diff");
    expect(stateOf(line("a", 0, 3))).toBe("diff");
  });

  it("progress counts counted of total and the differences @OPNAME-2", () => {
    const lines = [line("a", 10, null), line("b", 5, 5), line("c", 5, 3), line("d", 1, 2)];
    expect(progressOf(lines)).toEqual({ total: 4, counted: 3, todo: 1, match: 1, diff: 2 });
    expect(differences(lines).map((l) => l.id)).toEqual(["c", "d"]);
  });

  it("reads a typed count as digits only, empty as not counted @OPNAME-3", () => {
    expect(readCount("")).toBeNull();
    expect(readCount("  ")).toBeNull();
    expect(readCount("1.240")).toBe(1240);
    expect(readCount("-3")).toBe(3);
    expect(readCount("0")).toBe(0);
  });

  it("a scan finds a batch number first, then a SKU's first uncounted line, any case @OPNAME-4", () => {
    const lines = [
      line("1", 5, 5, { productSku: "PCT", batchNumber: "B1" }),
      line("2", 5, null, { productSku: "PCT", batchNumber: "B2" }),
      line("3", 5, null, { productSku: "AMX", batchNumber: "pct" }),
    ];
    expect(findLine(lines, " pct ")?.id).toBe("3");
    expect(findLine(lines, "b1")?.id).toBe("1");
    expect(findLine(lines.slice(0, 2), "pct")?.id).toBe("2");
    expect(findLine([lines[0]], "PCT")?.id).toBe("1");
    expect(findLine(lines, "nope")).toBeUndefined();
    expect(findLine(lines, "  ")).toBeUndefined();
  });

  it("keeps scanned lines on top and lines typed this visit in the list @OPNAME-10", () => {
    const lines = [line("a", 1, null), line("b", 1, 1), line("c", 1, null), line("d", 1, 0)];
    expect(rowsOf(lines, "todo", [], new Set()).map((l) => l.id)).toEqual(["a", "c"]);
    expect(rowsOf(lines, "todo", ["d"], new Set(["b"])).map((l) => l.id)).toEqual(["d", "a", "b", "c"]);
  });
});

describe("dispositions", () => {
  it("a surplus is only ever an adjustment; a shortage may be written off @OPNAME-5", () => {
    expect(dispositionChoices(3)).toEqual(["ADJUSTMENT"]);
    expect(dispositionChoices(0)).toEqual(["ADJUSTMENT"]);
    expect(dispositionChoices(-2)).toEqual(["ADJUSTMENT", "WRITE_OFF"]);
    expect(dispositionProblem("WRITE_OFF", "EXPIRED", 2)).toBe("positiveWriteOff");
  });

  it("a write-off needs its kind; an adjustment needs nothing @OPNAME-6", () => {
    expect(dispositionProblem("WRITE_OFF", "", -2)).toBe("kindRequired");
    expect(dispositionProblem("WRITE_OFF", "DAMAGED", -2)).toBeNull();
    expect(dispositionProblem("ADJUSTMENT", "", -2)).toBeNull();
  });

  it("finishing is blocked by a write-off that became a surplus or lacks its kind @OPNAME-7", () => {
    const lines = [
      line("ok", 5, 3, { disposition: "WRITE_OFF", writeOffKind: "EXPIRED" }),
      line("surplus", 5, 7, { disposition: "WRITE_OFF", writeOffKind: "EXPIRED" }),
      line("nokind", 5, 3, { disposition: "WRITE_OFF" }),
      line("todo", 5, null, { disposition: "WRITE_OFF" }),
      line("adj", 5, 9),
    ];
    expect(finishBlockers(lines).map((l) => l.id)).toEqual(["surplus", "nokind"]);
  });
});

describe("opname sessions", () => {
  it("names a new session by today's date @OPNAME-8", () => {
    expect(isoDay(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("recognises the one-draft-per-warehouse refusal @OPNAME-9", () => {
    expect(isDraftConflict(new ConnectError("a draft stocktake is already open in this warehouse", Code.FailedPrecondition))).toBe(true);
    expect(isDraftConflict(new ConnectError("a draft stocktake is already open", Code.Internal))).toBe(false);
    expect(isDraftConflict(new Error("draft"))).toBe(false);
  });

  it("shows draft as running, completed as passed, voided as skipped; only a draft is editable @OPNAME-11", () => {
    expect(statusBadge("DRAFT")).toBe("running");
    expect(statusBadge("COMPLETED")).toBe("passed");
    expect(statusBadge("VOIDED")).toBe("skipped");
    expect(isReadOnly("DRAFT")).toBe(false);
    expect(isReadOnly("COMPLETED")).toBe(true);
    expect(isReadOnly("VOIDED")).toBe(true);
  });
});
