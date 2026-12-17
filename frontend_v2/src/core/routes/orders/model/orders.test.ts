import { describe, expect, it } from "vitest";

import { PaymentSource, SalePaymentStatus, SaleStatus } from "@gen/pos_iface/v1/sale_pb";

import {
  canRefund,
  itemsText,
  payKey,
  periodWindow,
  receiptText,
  requestOfQuick,
  salesCsv,
  statusKey,
  waLink,
  waPhone,
} from "./orders";

const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h);
const sec = (d: Date) => BigInt(Math.floor(d.getTime() / 1000));

describe("order list filters", () => {
  it("maps each status chip to the server's filter; Belum lunas is every owed credit sale @ORD-1", () => {
    expect(requestOfQuick("all")).toEqual({ status: SaleStatus.UNSPECIFIED, paymentStatus: SalePaymentStatus.UNSPECIFIED });
    expect(requestOfQuick("done").status).toBe(SaleStatus.COMPLETED);
    expect(requestOfQuick("unpaid")).toEqual({ status: SaleStatus.UNSPECIFIED, paymentStatus: SalePaymentStatus.UNPAID });
    expect(requestOfQuick("refunded").status).toBe(SaleStatus.REFUNDED);
    expect(requestOfQuick("voided").status).toBe(SaleStatus.VOIDED);
  });

  it("periods are local days, [from, to), all time open @ORD-2", () => {
    const now = at(2026, 12, 15, 14);
    expect(periodWindow("today", now)).toEqual({ fromUnix: sec(at(2026, 12, 15)), toUnix: sec(at(2026, 12, 16)) });
    expect(periodWindow("yesterday", now)).toEqual({ fromUnix: sec(at(2026, 12, 14)), toUnix: sec(at(2026, 12, 15)) });
    expect(periodWindow("week", now).fromUnix).toBe(sec(at(2026, 12, 9)));
    expect(periodWindow("month", now).fromUnix).toBe(sec(at(2026, 11, 16)));
    expect(periodWindow("thisMonth", now).fromUnix).toBe(sec(at(2026, 12, 1)));
    expect(periodWindow("all", now)).toEqual({ fromUnix: 0n, toUnix: 0n });
  });
});

describe("a sale's words", () => {
  it("a finished credit sale still owed reads Belum lunas / Lewat tempo, not Selesai @ORD-3", () => {
    const done = { status: SaleStatus.COMPLETED, paymentStatus: SalePaymentStatus.PAID };
    expect(statusKey(done)).toBe("done");
    expect(statusKey({ ...done, paymentStatus: SalePaymentStatus.UNPAID })).toBe("unpaid");
    expect(statusKey({ ...done, paymentStatus: SalePaymentStatus.OVERDUE })).toBe("overdue");
    expect(statusKey({ status: SaleStatus.REFUNDED, paymentStatus: SalePaymentStatus.UNPAID })).toBe("refunded");
    expect(statusKey({ status: SaleStatus.VOIDED, paymentStatus: SalePaymentStatus.UNSPECIFIED })).toBe("voided");
    expect(payKey({ isCredit: true, paymentSource: PaymentSource.CASH })).toBe("credit");
    expect(payKey({ isCredit: false, paymentSource: PaymentSource.NON_CASH })).toBe("nonCash");
    expect(payKey({ isCredit: false, paymentSource: PaymentSource.UNSPECIFIED })).toBe("none");
  });

  it("names one item with its quantity, else the first two and +n @ORD-6", () => {
    expect(itemsText([])).toBe("—");
    expect(itemsText([{ productName: "Amlodipine 5 mg", qty: 20, unitName: "strip" }])).toBe("Amlodipine 5 mg ×20 strip");
    expect(itemsText([{ productName: "Vitamin C", qty: 1, unitName: "botol" }])).toBe("Vitamin C");
    const three = ["A", "B", "C"].map((n) => ({ productName: n, qty: 1, unitName: "pcs" }));
    expect(itemsText(three)).toBe("A, B +1");
    const csv = salesCsv(
      [{ saleNo: "TRX-0195", at: sec(at(2026, 12, 15, 9)), cashier: "Rina", customer: "=Budi", items: "A, B", pay: "Tunai", status: "Selesai", total: 12_000n, outstanding: 0n }],
      ["No.", "Waktu", "Kasir", "Pelanggan", "Item", "Bayar", "Status", "Total", "Sisa"],
    );
    expect(csv.split("\r\n")[1]).toBe(`TRX-0195,2026-12-15 09:00,Rina,'=Budi,"A, B",Tunai,Selesai,12000,0`);
  });
});

describe("refund window", () => {
  const now = at(2026, 12, 15, 12);
  const sale = (daysAgo: number, status = SaleStatus.COMPLETED) => ({ status, completedAt: sec(now) - BigInt(daysAgo * 86_400) });
  it("a finished sale refunds within the shop's window; 0 = no limit; unknown window = no button @ORD-4", () => {
    expect(canRefund(sale(6), 7, now)).toBe(true);
    expect(canRefund(sale(8), 7, now)).toBe(false);
    expect(canRefund(sale(400), 0, now)).toBe(true);
    expect(canRefund(sale(1, SaleStatus.REFUNDED), 7, now)).toBe(false);
    expect(canRefund(sale(1), undefined, now)).toBe(false);
  });
});

describe("WhatsApp receipt", () => {
  it("turns a shop-written phone into wa.me digits and the receipt into plain text @ORD-5", () => {
    expect(waPhone("0812-3345 7781")).toBe("6281233457781");
    expect(waPhone("+62 812 3345 7781")).toBe("6281233457781");
    expect(waPhone("81233457781")).toBe("6281233457781");
    expect(waPhone("123")).toBe("");
    const text = receiptText({
      shop: "Apotek Sehat",
      no: "TRX-0195",
      when: "15 Des 2026 09:00",
      lines: [{ name: "Paracetamol", qty: 2, unit: "strip", total: "Rp 18.000" }],
      totalLabel: "Total",
      total: "Rp 18.000",
      extra: [],
      thanks: "Terima kasih.",
    });
    expect(text).toBe("*Apotek Sehat*\nTRX-0195 · 15 Des 2026 09:00\n\nParacetamol\n  2 strip = Rp 18.000\n\n*Total: Rp 18.000*\n\nTerima kasih.");
    expect(waLink("0812 1", "a b")).toBe("https://wa.me/?text=a%20b");
    expect(waLink("08123456789", "a b")).toBe("https://wa.me/628123456789?text=a%20b");
  });
});
