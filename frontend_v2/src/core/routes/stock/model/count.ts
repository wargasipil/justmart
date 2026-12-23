import { Code, ConnectError } from "@connectrpc/connect";

// An opname (stocktake) as pure functions over the server's lines: the
// difference and state of a line, the progress, what a scan finds, the
// disposition rules and what blocks finishing.

export interface LineLike {
  id: string;
  productName: string;
  productSku: string;
  batchNumber: string;
  expectedQty: number;
  counted: boolean;
  countedQty: number;
  disposition: string; // ADJUSTMENT | WRITE_OFF
  writeOffKind: string;
}

export const diffOf = (l: LineLike): number | null => (l.counted ? l.countedQty - l.expectedQty : null);

export type LineState = "todo" | "diff" | "match";
export const lineStates: readonly LineState[] = ["todo", "diff", "match"];

export function stateOf(l: LineLike): LineState {
  const d = diffOf(l);
  return d === null ? "todo" : d === 0 ? "match" : "diff";
}

export interface Progress extends Record<LineState, number> {
  total: number;
  counted: number;
}

export function progressOf(lines: readonly LineLike[]): Progress {
  const p: Progress = { total: lines.length, counted: 0, todo: 0, diff: 0, match: 0 };
  for (const l of lines) p[stateOf(l)]++;
  p.counted = p.diff + p.match;
  return p;
}

// readCount reads a typed count: digits only, empty = not counted.
export function readCount(text: string): number | null {
  const digits = text.replace(/\D/g, "");
  return digits === "" ? null : Number(digits);
}

// findLine reads a scan or a typed code: a batch number first, then a SKU
// (its first line not counted yet, else its first), any case.
export function findLine<L extends LineLike>(lines: readonly L[], code: string): L | undefined {
  const q = code.trim().toLowerCase();
  if (q === "") return undefined;
  const byBatch = lines.find((l) => l.batchNumber.toLowerCase() === q);
  if (byBatch) return byBatch;
  const bySku = lines.filter((l) => l.productSku.toLowerCase() === q);
  return bySku.find((l) => !l.counted) ?? bySku[0];
}

// rowsOf orders the desktop table: the scanned lines first (last scanned on
// top), then the lines of the chip; a line typed in this visit stays even
// when it no longer matches the chip, so it does not jump away mid-typing.
export function rowsOf<L extends LineLike>(
  lines: readonly L[],
  quick: LineState,
  scanned: readonly string[],
  touched: ReadonlySet<string>,
): L[] {
  const byId = new Map(lines.map((l) => [l.id, l]));
  const pinned = new Set(scanned);
  const top = scanned.map((k) => byId.get(k)).filter((l): l is L => l !== undefined);
  const rest = lines.filter((l) => !pinned.has(l.id) && (stateOf(l) === quick || touched.has(l.id)));
  return [...top, ...rest];
}

// Disposition: what happens to a difference when the opname finishes.
// A surplus (positive) is always an adjustment; a shortage may be written
// off, and a write-off needs its kind (CompleteStocktake refuses otherwise).
export type Disposition = "ADJUSTMENT" | "WRITE_OFF";

export function dispositionChoices(variance: number): Disposition[] {
  return variance < 0 ? ["ADJUSTMENT", "WRITE_OFF"] : ["ADJUSTMENT"];
}

export type DispositionProblem = "positiveWriteOff" | "kindRequired" | null;

export function dispositionProblem(d: Disposition, kind: string, variance: number): DispositionProblem {
  if (d !== "WRITE_OFF") return null;
  if (variance > 0) return "positiveWriteOff";
  if (!kind) return "kindRequired";
  return null;
}

// finishBlockers are the lines CompleteStocktake would refuse: a write-off
// whose count became a surplus, or a write-off without its kind.
export function finishBlockers<L extends LineLike>(lines: readonly L[]): L[] {
  return lines.filter((l) => {
    const d = diffOf(l);
    if (d === null || l.disposition !== "WRITE_OFF") return false;
    return dispositionProblem("WRITE_OFF", l.writeOffKind, d) !== null;
  });
}

// differences are the counted lines that do not match (what Finish adjusts).
export const differences = <L extends LineLike>(lines: readonly L[]) => lines.filter((l) => stateOf(l) === "diff");

export type SessionStatus = "DRAFT" | "COMPLETED" | "VOIDED";

// statusBadge maps a session status onto the kit's StatusBadge.
export function statusBadge(status: string): "running" | "passed" | "skipped" {
  return status === "COMPLETED" ? "passed" : status === "VOIDED" ? "skipped" : "running";
}

export const isReadOnly = (status: string) => status !== "DRAFT";

// isDraftConflict: StartStocktake refuses a second DRAFT in one warehouse
// with FailedPrecondition "stocktake.draft_open" (an older server: the prose
// "a draft stocktake is already open in this warehouse").
export function isDraftConflict(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.FailedPrecondition &&
    (err.rawMessage === "stocktake.draft_open" || /draft/i.test(err.rawMessage))
  );
}

// isoDay is a local date as YYYY-MM-DD, used in the default session name.
export function isoDay(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// lotsToAdd: the lots a search found for "Tambah batch" on an opname, each
// marked when it is already on the sheet (it cannot be added twice).
export function lotsToAdd<B extends { id: string }>(found: readonly B[], lines: readonly { batchId: string }[]): { b: B; inSheet: boolean }[] {
  const have = new Set(lines.map((l) => l.batchId));
  return found.map((b) => ({ b, inSheet: have.has(b.id) }));
}
