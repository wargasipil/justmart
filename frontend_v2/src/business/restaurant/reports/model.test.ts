import { describe, expect, it } from "vitest";

import { create } from "@bufbuild/protobuf";
import { RestoActionKind, RestoActionSchema, RestoFiguresSchema } from "@gen/pos_iface/v1/resto_report_pb";
import { OrderType, SaleSchema, SaleStatus, SaleTenderSchema, TenderMethod } from "@gen/pos_iface/v1/sale_pb";
import type { TFunction } from "i18next";

import { actionLines, average, busiest, costTone, csvOf, dashboardWindows, hourSpan, pct, turnover, typeLabel, viewOf } from "./model";
import { isOpenOrder, kindText, orderNo, payWords } from "./orders";

// A t() that shows the key and its values, so the tests read what is asked.
const t = ((key: string, v?: Record<string, unknown>) => (v ? `${key.split(".").slice(-2).join(".")}${JSON.stringify(v)}` : key.split(".").slice(-2).join("."))) as unknown as TFunction;

describe("restaurant reports model", () => {
  it("food cost against its category's target, windows, turnover @RESTO-119", () => {
    const f = (foodCostBp: number, targetBp: number, foodSales = 1000n) => create(RestoFiguresSchema, { foodCostBp, targetBp, foodSales });
    expect(costTone(f(3800, 3500))).toBe("over");
    expect(costTone(f(2300, 2500))).toBe("ok");
    expect(costTone(f(2300, 0))).toBe("none");
    expect(costTone(f(0, 2500, 0n))).toBe("none");
    expect(pct(3149)).toBe("31%");
    expect(average(6_240_500, 136)).toBe(45_900);
    expect(turnover(58, 24, "id")).toBe("2,4");
    expect(turnover(0, 0, "en")).toBe("0.0");

    // Today vs the same weekday last week, as [local midnight, next midnight).
    const w = dashboardWindows("today", "2026-12-19");
    expect(Number(w.now.toUnix - w.now.fromUnix)).toBe(86400);
    expect(Number(w.now.fromUnix - w.before.fromUnix)).toBe(7 * 86400);

    expect(typeLabel("channel:abc", "GoFood", t)).toBe("GoFood");
    expect(typeLabel("DINE_IN", "", t)).toBe("types.DINE_IN");
    expect(viewOf("shift")).toBeNull();
    const hours = Array.from({ length: 24 }, (_, h) => (h === 19 ? 900n : h === 8 ? 10n : 0n));
    expect(busiest(hours)).toBe(19);
    expect(hourSpan(hours)).toEqual([8, 21]);
    expect(csvOf(["a", "b"], [["x,y", 1]])).toBe('a,b\n"x,y",1');
  });

  it("Perlu tindakan: words, order and the page each opens @RESTO-119", () => {
    const lines = actionLines(
      [
        create(RestoActionSchema, { kind: RestoActionKind.NEGATIVE_STOCK, count: 1, name: "Kerupuk", qty: 4n, unit: "pcs" }),
        create(RestoActionSchema, { kind: RestoActionKind.LOW_STOCK, count: 3 }),
        create(RestoActionSchema, { kind: RestoActionKind.TABLE_LONG, count: 1, name: "4", minutes: 96 }),
        create(RestoActionSchema, { kind: RestoActionKind.KITCHEN, count: 4, minutes: 18 }),
        create(RestoActionSchema, { kind: RestoActionKind.DRAWER_OPEN, count: 1, name: "Laci 1", who: "Dewi", atUnix: 0n }),
      ],
      t,
    );
    expect(lines.map((l) => [l.id, l.tone, l.href])).toEqual([
      ["negative", "urgent", "/ingredients"],
      ["low", "soon", "/purchasing/new"],
      ["table", "soon", "/tables"],
      ["kitchen", "info", "/kitchen"],
      ["drawer", "info", "/shifts"],
    ]);
    expect(lines[0]!.text).toBe('todo.negative{"name":"Kerupuk","qty":4,"unit":"pcs"}');
  });

  it("Pesanan's Jenis and Bayar words @RESTO-119", () => {
    const sale = (init: Parameters<typeof create<typeof SaleSchema>>[1]) => create(SaleSchema, { status: SaleStatus.COMPLETED, ...init });
    expect(orderNo(sale({ queueNo: 41, saleNo: "S-1" }))).toBe("A-041");
    expect(orderNo(sale({ saleNo: "S-1" }))).toBe("S-1");
    expect(kindText(sale({ tableName: "4", billLabel: "B" }), t)).toBe('orders.table{"name":"4"} · orders.bill{"label":"B"}');
    expect(kindText(sale({ channelName: "GoFood", orderType: OrderType.OJOL }), t)).toBe("GoFood");
    expect(kindText(sale({ orderType: OrderType.TAKEAWAY }), t)).toBe("types.TAKEAWAY");
    const split = sale({
      tenders: [create(SaleTenderSchema, { method: TenderMethod.CASH }), create(SaleTenderSchema, { method: TenderMethod.QRIS })],
    });
    expect(payWords(split, t)).toBe("method.cash + method.qris");
    expect(payWords(sale({ channelName: "GoFood" }), t)).toBe('orders.wallet{"name":"GoFood"}');
    const open = sale({ status: SaleStatus.DRAFT, sentAt: 5n });
    expect(isOpenOrder(open)).toBe(true);
    expect(payWords(open, t)).toBe("—");
    expect(isOpenOrder(sale({ status: SaleStatus.DRAFT }))).toBe(false);
  });
});
