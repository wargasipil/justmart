import { CUSTOM, type DayRange, intersect, localWindow, utcWindow, type UnixWindow } from "../../../lib/period";
import { type Quick, quickRange } from "./expiry";

// The Batch page's find-by-date: next to the expiry chips, a range of days
// on either the day a lot came in (Diterima) or its expiry (Kedaluwarsa).
// "any" = no date filter (where the page opens).

export type BatchDateField = "received" | "expiry";
export const BATCH_DATE_FIELDS: readonly BatchDateField[] = ["received", "expiry"];
export const ANY_DATE = "any";

export interface BatchDates {
  field: BatchDateField;
  // on is ANY_DATE or CUSTOM; range holds the days when on is CUSTOM.
  on: string;
  range: DayRange | null;
}

export const noDates: BatchDates = { field: "received", on: ANY_DATE, range: null };

export const datesOn = (d: BatchDates) => d.on === CUSTOM && d.range !== null;

export interface BatchDateRequest extends UnixWindow {
  dateField: "expiry";
  receivedFromUnix: bigint;
  receivedToUnix: bigint;
}

// batchDateRequest: the ListBatches date part of a chip and the date filter.
// The chip always speaks about the expiry (from/to); an expiry range is cut
// down to where it meets the chip's (no overlap = no rows, never all), a
// received range rides in received_from/to.
export function batchDateRequest(q: Quick, d: BatchDates, today?: Parameters<typeof quickRange>[1]): BatchDateRequest {
  const chip = quickRange(q, today);
  const none = { receivedFromUnix: 0n, receivedToUnix: 0n };
  if (!datesOn(d)) return { dateField: "expiry", ...chip, ...none };
  if (d.field === "expiry") return { dateField: "expiry", ...intersect(chip, utcWindow(d.range!)), ...none };
  const r = localWindow(d.range!);
  return { dateField: "expiry", ...chip, receivedFromUnix: r.fromUnix, receivedToUnix: r.toUnix };
}
