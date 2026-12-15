import type { Ymd } from "@wargasipil/san-ui-kit";

import { EntryKind, type MoneyTxn } from "./model";
import { daysFrom, ymdOfUnix } from "./time";

// Reconciling: comparing the balance the bank (or wallet) shows with the
// app's, guessing why they differ, and counting a cash drawer note by note.
// Pure functions, unit-tested.

// difference is what the bank (or the count) shows minus what the app shows:
// negative when the bank has less, 0 when they match.
export function difference(bank: number, app: number): number {
  return bank - app;
}

export type CauseTxn = Pick<MoneyTxn, "id" | "amount" | "kind" | "occurredAt" | "note" | "saleNo" | "poNo" | "otherAccountName">;

// Cause is a likely reason for a difference: a movement the app has that the
// bank had not booked yet (a deposit made late in the day). Keuangan books
// no bank fees by hand, so the earlier "fee not recorded yet" guess is gone.
export interface Cause {
  id: string;
  kind: "inTransit";
  amount: number;
  txn: CauseTxn;
}

// effectOf is how much a cause explains of a difference: ticking it takes
// that much off.
export const effectOf = (cause: Cause): number => -cause.amount;

// remaining is the difference the ticked causes leave unexplained.
export function remaining(diff: number, ticked: readonly Cause[]): number {
  return ticked.reduce((left, c) => left - effectOf(c), diff);
}

// likelyCauses lists the newest movements of today and yesterday (they may
// not have reached the bank), up to `at`; a movement that would explain the
// whole difference comes first. `txns` is the account's ledger, newest first
// (as the server lists it).
export function likelyCauses(txns: readonly CauseTxn[], day: Ymd, at: number, diff: number): Cause[] {
  if (diff === 0) return [];
  const causes = txns
    .filter((x) => {
      if (Number(x.occurredAt) > at || x.kind === EntryKind.OPENING_BALANCE || x.kind === EntryKind.ADJUSTMENT) return false;
      const d = ymdOfUnix(x.occurredAt);
      if (!d) return false;
      const days = daysFrom(d, day);
      return days >= 0 && days <= 1;
    })
    .slice(0, 3)
    .map<Cause>((x) => ({ id: `transit-${x.id}`, kind: "inTransit", amount: Number(x.amount), txn: x }));
  const whole = (c: Cause) => (effectOf(c) === diff ? 0 : 1);
  return causes
    .map((c, i) => ({ c, i }))
    .sort((a, b) => whole(a.c) - whole(b.c) || a.i - b.i)
    .map((x) => x.c);
}

// The banknotes counted in a cash drawer, largest first; coins are typed as
// one amount.
export const notes = [100000, 50000, 20000, 10000, 5000, 2000, 1000] as const;
export type Note = (typeof notes)[number];
export type NoteCounts = Partial<Record<Note, number>>;

// countTotal adds up a cash count: each note times how many, plus the coins.
export function countTotal(counts: NoteCounts, coins: number | null): number {
  return notes.reduce((sum, n) => sum + n * (counts[n] ?? 0), 0) + (coins ?? 0);
}

// readCount reads a typed number of notes: digits only, empty is 0.
export function readCount(text: string): number {
  const digits = text.replace(/\D/g, "").slice(0, 6);
  return digits === "" ? 0 : Number(digits);
}

// countLine words a count for the reconciliation's note (Keuangan keeps no
// count per note): "100000×3, 5000×2, koin 1500". `coinsWord` is the
// translated word for coins.
export function countLine(counts: NoteCounts, coins: number | null, coinsWord: string): string {
  const parts = notes.filter((n) => counts[n]).map((n) => `${n}×${counts[n]}`);
  if (coins) parts.push(`${coinsWord} ${coins}`);
  return parts.join(", ");
}

// COIN_LINE is the denomination the coins are sent under: they are typed as
// one amount, so they go as that many 1-rupiah "coins" (the server sums
// denomination × count; any denomination is accepted).
export const COIN_LINE = 1;

export interface CashCountLine {
  denomination: number;
  count: number;
}

// cashCountLines is a count as ReconcileAccount's cash_count: one line per
// note counted, largest first, then the coins. Their sum is the count's
// total (the server takes it as the actual balance).
export function cashCountLines(counts: NoteCounts, coins: number | null): CashCountLine[] {
  const lines: CashCountLine[] = notes.filter((n) => counts[n]).map((n) => ({ denomination: n, count: counts[n]! }));
  if (coins) lines.push({ denomination: COIN_LINE, count: coins });
  return lines;
}

export const linesTotal = (lines: readonly CashCountLine[]) => lines.reduce((s, l) => s + l.denomination * l.count, 0);

export interface CheckRequest {
  // statementAt is 0 (= now) for a check of today, else the end of the
  // statement's day: the server compares with the balance AT that moment
  // and dates a booked difference there.
  statementAt: number;
  actualBalance: number;
  // recordOnly keeps the difference out of the statement (only noted).
  recordOnly: boolean;
  cashCount: CashCountLine[];
  note: string;
}

// checkRequest builds a reconciliation or a cash count. `book` writes the
// difference into the statement (an ADJUSTMENT, "Catat selisih sebagai
// biaya"); otherwise it is only recorded. A cash count sends its lines and
// lets the server add them up (actual 0).
export function checkRequest(o: {
  day: Ymd;
  today: Ymd;
  endOfDay: number;
  actual: number;
  book: boolean;
  note: string;
  count?: CashCountLine[];
}): CheckRequest {
  const isToday = o.day.year === o.today.year && o.day.month === o.today.month && o.day.day === o.today.day;
  const count = o.count ?? [];
  return {
    statementAt: isToday ? 0 : o.endOfDay,
    actualBalance: count.length ? 0 : o.actual,
    recordOnly: !o.book,
    cashCount: count,
    note: o.note.trim(),
  };
}

// countOf reads a saved count back: the notes, and the coins line.
export function countOf(lines: readonly CashCountLine[]): { counts: NoteCounts; coins: number } {
  const counts: NoteCounts = {};
  let coins = 0;
  for (const l of lines) {
    if ((notes as readonly number[]).includes(l.denomination)) counts[l.denomination as Note] = (counts[l.denomination as Note] ?? 0) + l.count;
    else coins += l.denomination * l.count;
  }
  return { counts, coins };
}
