import { describe, expect, it } from "vitest";

import type { Ymd } from "@wargasipil/san-ui-kit";

const ymd = (year: number, month: number, day: number): Ymd => ({ year, month, day });

import { POStatus } from "@gen/purchasing_iface/v1/order_pb";

import { CUSTOM, dayRange, localWindow, utcWindow } from "../../lib/period";
import { quickWindow, windowOf } from "../orders/model/orders";
import { listWindow } from "../purchasing/model/period";
import { chipCounts, QUICKS, requestOfQuick } from "../purchasing/model/status";
import { batchDateRequest, noDates } from "./model/batchDates";
import { quickRange } from "./model/expiry";
import { periodRange } from "./model/movements";

// Find by date on the four lists (Pesanan, Restok, Mutasi stok, Batch).

const now = new Date(2026, 11, 15, 10);
const nov = dayRange(ymd(2026, 11, 1), ymd(2026, 11, 30));
const sec = (d: Date) => BigInt(Math.floor(d.getTime() / 1000));

describe("Pesanan periods", () => {
  it("Belum lunas lists every owed sale whatever the period; the other chips follow it, a range too @DATE-4", () => {
    expect(quickWindow("unpaid", "today", null, now)).toEqual({ fromUnix: 0n, toUnix: 0n });
    expect(quickWindow("unpaid", CUSTOM, nov, now)).toEqual({ fromUnix: 0n, toUnix: 0n });
    expect(quickWindow("all", "today", null, now)).toEqual({ fromUnix: sec(new Date(2026, 11, 15)), toUnix: sec(new Date(2026, 11, 16)) });
    expect(quickWindow("done", CUSTOM, nov, now)).toEqual(localWindow(nov));
    // a custom period whose days were lost (hand-edited URL) covers everything
    expect(windowOf(CUSTOM, null, now)).toEqual({ fromUnix: 0n, toUnix: 0n });
  });
});

describe("Restok chips and periods", () => {
  it("Semua is every state (its count the sum); Perlu tindakan ignores the period, a range applies to the rest @DATE-5", () => {
    expect(QUICKS.slice(0, 2)).toEqual(["action", "all"]);
    expect(requestOfQuick("all")).toEqual({ status: POStatus.PO_STATUS_UNSPECIFIED, needsAction: false });
    const counts = chipCounts({
      statusCounts: [
        { status: POStatus.PO_STATUS_DRAFT, count: 2n },
        { status: POStatus.PO_STATUS_RECEIVED, count: 3n },
        { status: POStatus.PO_STATUS_VOIDED, count: 1n },
      ],
      needsActionCount: 4n,
    });
    expect(counts.all).toBe(6);
    expect(counts.action).toBe(4);
    expect(listWindow(CUSTOM, false, now, nov)).toEqual(localWindow(nov));
    expect(listWindow(CUSTOM, true, now, nov)).toEqual({ fromUnix: 0n, toUnix: 0n });
  });
});

describe("Mutasi and Batch dates", () => {
  it("Mutasi takes a range of one's own beside today / 7 / 30 days @DATE-6", () => {
    expect(periodRange(CUSTOM, now, nov)).toEqual(localWindow(nov));
    expect(periodRange(CUSTOM, now, null)).toEqual({ fromUnix: 0n, toUnix: 0n });
    expect(periodRange("today", now)).toEqual({ fromUnix: sec(new Date(2026, 11, 15)), toUnix: sec(new Date(2026, 11, 16)) });
  });

  it("Batch: a received range rides beside the expiry chip; an expiry range is cut to the chip's @DATE-7", () => {
    const today = ymd(2026, 12, 15);
    // no date filter: the chip alone
    expect(batchDateRequest("action", noDates, today)).toEqual({ dateField: "expiry", ...quickRange("action", today), receivedFromUnix: 0n, receivedToUnix: 0n });
    // received in November + the chip on the expiry
    const recv = batchDateRequest("soon", { field: "received", on: CUSTOM, range: nov }, today);
    expect(recv).toEqual({ dateField: "expiry", ...quickRange("soon", today), receivedFromUnix: localWindow(nov).fromUnix, receivedToUnix: localWindow(nov).toUnix });
    // expiring in March 2027 under "Semua": exactly March
    const march = dayRange(ymd(2027, 3, 1), ymd(2027, 3, 31));
    expect(batchDateRequest("all", { field: "expiry", on: CUSTOM, range: march }, today)).toMatchObject(utcWindow(march));
    // expiring in March 2027 under "Kedaluwarsa" (already expired): no overlap, an empty window
    const none = batchDateRequest("expired", { field: "expiry", on: CUSTOM, range: march }, today);
    expect(none.fromUnix).toBe(none.toUnix);
  });
});
