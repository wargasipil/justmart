import { describe, expect, it } from "vitest";

import { TicketKind } from "@gen/pos_iface/v1/kitchen_pb";
import { OrderType } from "@gen/pos_iface/v1/sale_pb";

import { ageOf, ageText, periodFrom, sortForScreen, ticketTitle } from "./model";

const t = (key: string, vars?: Record<string, unknown>) => {
  const k = key.replace("pack.restaurant.kitchen.", "");
  if (k === "table") return `Meja ${vars?.name}`;
  if (k === "minutes") return `${vars?.n} mnt`;
  return { new: "baru", "type.ojol": "Ojol", "type.takeaway": "Bawa pulang", "type.dineIn": "Makan di sini" }[k] ?? k;
};

describe("kitchen screen", () => {
  it("colours a card by its age: new, amber past 5, red past 15 @RESTO-100", () => {
    const now = 10_000;
    expect(ageOf(BigInt(now - 60), now, 5, 15)).toBe("new");
    expect(ageOf(BigInt(now - 5 * 60), now, 5, 15)).toBe("warn");
    expect(ageOf(BigInt(now - 14 * 60), now, 5, 15)).toBe("warn");
    expect(ageOf(BigInt(now - 15 * 60), now, 5, 15)).toBe("late");
    expect(ageOf(BigInt(now - 9 * 60), now, 8, 20)).toBe("warn");
    expect(ageText(BigInt(now - 30), now, t)).toBe("baru");
    expect(ageText(BigInt(now - 18 * 60), now, t)).toBe("18 mnt");
  });

  it("titles a card like the mockup @RESTO-100", () => {
    const base = { kind: TicketKind.ORDER, round: 1, queueNo: 32, orderName: "", tableName: "", orderType: OrderType.DINE_IN };
    expect(ticketTitle({ ...base, tableName: "6" }, t)).toBe("Meja 6 · R1");
    expect(ticketTitle({ ...base, tableName: "4", round: 2 }, t)).toBe("Meja 4 · R2");
    expect(ticketTitle({ ...base, orderType: OrderType.TAKEAWAY }, t)).toBe("A-032 · Bawa pulang");
    expect(ticketTitle({ ...base, orderType: OrderType.OJOL, orderName: "GoFood F-118" }, t)).toBe("Ojol · GoFood F-118");
    expect(ticketTitle({ ...base, kind: TicketKind.VOID, tableName: "4" }, t)).toBe("Meja 4");
  });

  it("puts BATAL first, then the oldest left @RESTO-100", () => {
    const tk = (id: string, at: number, kind = TicketKind.ORDER) => ({ id, createdAt: BigInt(at), kind });
    const got = sortForScreen([tk("c", 30), tk("a", 10), tk("v", 50, TicketKind.VOID), tk("b", 20)]).map((x) => x.id);
    expect(got).toEqual(["v", "a", "b", "c"]);
  });

  it("starts a void log period at local midnight", () => {
    const now = new Date(2026, 11, 19, 15, 30);
    expect(new Date(periodFrom("today", now) * 1000).getDate()).toBe(19);
    expect(new Date(periodFrom("7d", now) * 1000).getDate()).toBe(13);
    expect(new Date(periodFrom("30d", now) * 1000).getMonth()).toBe(10);
  });
});
