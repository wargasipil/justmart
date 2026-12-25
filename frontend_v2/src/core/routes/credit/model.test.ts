import { describe, expect, it } from "vitest";

import { SalePaymentStatus } from "@gen/pos_iface/v1/sale_pb";

import {
  addDays,
  agingRows,
  checkCreditCheckout,
  checkReceivePayment,
  creditOwed,
  creditRequest,
  type CreditCheckoutForm,
  paymentStatusView,
  receiveDefaults,
} from "./model";

const today = { year: 2026, month: 12, day: 15 };

describe("Tempo checkout", () => {
  const ok: CreditCheckoutForm = {
    customerId: "c1",
    dueDate: addDays(today, 30),
    downPayment: 5_000,
    total: 30_000,
    hasItems: true,
    cash: true,
    paid: 10_000,
  };

  it("names each problem on its field @CREDIT-14", () => {
    expect(checkCreditCheckout({ ...ok, customerId: "" }, today)).toEqual({ customer: { key: "customerRequired" } });
    expect(checkCreditCheckout({ ...ok, dueDate: null }, today).dueDate).toEqual({ key: "dueDateRequired" });
    expect(checkCreditCheckout({ ...ok, dueDate: addDays(today, -1) }, today).dueDate).toEqual({ key: "dueDatePast" });
    expect(checkCreditCheckout({ ...ok, dueDate: today }, today)).toEqual({}); // due today is fine
    expect(checkCreditCheckout({ ...ok, downPayment: 30_000 }, today).downPayment?.key).toBe("downPaymentTooHigh");
    expect(checkCreditCheckout({ ...ok, downPayment: -1 }, today).downPayment?.key).toBe("downPaymentNegative");
    expect(checkCreditCheckout({ ...ok, paid: 4_000 }, today).paid).toEqual({ key: "paidBelowDown", vars: { down: 5_000 } });
    expect(checkCreditCheckout({ ...ok, cash: false, paid: 0 }, today)).toEqual({});
  });

  // Card TP1: "Uang muka harus kurang dari total" showed with a down payment
  // of 0 whenever the cart total was 0 (Tempo picked before the first scan).
  it("never faults a down payment of 0 or empty; Rp 0 is its own problem @CREDIT-26", () => {
    const none = { ...ok, downPayment: null, paid: null };
    // no down payment: always fine while there is something to owe
    for (const downPayment of [null, 0]) {
      expect(checkCreditCheckout({ ...none, downPayment }, today)).toEqual({});
      expect(checkCreditCheckout({ ...none, downPayment, cash: false }, today)).toEqual({});
      expect(checkCreditCheckout({ ...none, downPayment, total: 1 }, today)).toEqual({});
    }
    // an empty cart (no total yet): nothing about the down payment or total
    for (const downPayment of [null, 0, 5_000]) {
      expect(checkCreditCheckout({ ...none, downPayment, total: 0, hasItems: false }, today)).toEqual({});
    }
    // a cart of Rp 0 cannot be owed: said as such, never as a down payment fault
    expect(checkCreditCheckout({ ...none, total: 0 }, today)).toEqual({ total: { key: "totalZero" } });
    expect(checkCreditCheckout({ ...none, downPayment: 0, total: 0 }, today)).toEqual({ total: { key: "totalZero" } });
    // a real down payment of the total or more
    expect(checkCreditCheckout({ ...ok, downPayment: 30_000, paid: 30_000 }, today)).toEqual({
      downPayment: { key: "downPaymentTooHigh", vars: { total: 30_000, down: 30_000 } },
    });
    expect(checkCreditCheckout({ ...ok, downPayment: 40_000, paid: 40_000 }, today).downPayment?.key).toBe("downPaymentTooHigh");
    expect(checkCreditCheckout({ ...ok, downPayment: 29_999, paid: 29_999 }, today)).toEqual({});
    // the total dropping under a typed down payment turns it into a real fault
    expect(checkCreditCheckout({ ...ok, downPayment: 20_000, paid: 20_000, total: 18_000 }, today).downPayment?.key).toBe("downPaymentTooHigh");
    // no down payment sends 0
    expect(creditRequest(none).downPayment).toBe(0n);
  });

  it("gives the request and what stays owed @CREDIT-14", () => {
    expect(checkCreditCheckout(ok, today)).toEqual({});
    expect(creditOwed(ok)).toBe(25_000);
    expect(creditOwed({ total: 30_000, downPayment: null })).toBe(30_000);
    expect(creditRequest(ok)).toEqual({ isCredit: true, dueDate: "2027-01-14", downPayment: 5_000n });
  });
});

describe("payment status", () => {
  it("words Lunas, Belum lunas and Lewat tempo @CREDIT-15", () => {
    expect(paymentStatusView(SalePaymentStatus.PAID, "", today)).toMatchObject({ key: "paid", tone: "good" });
    expect(paymentStatusView(SalePaymentStatus.UNPAID, "2026-12-20", today)).toMatchObject({
      key: "unpaid",
      tone: "warning",
      days: 5,
      due: { year: 2026, month: 12, day: 20 },
    });
    expect(paymentStatusView(SalePaymentStatus.OVERDUE, "2026-12-01", today)).toMatchObject({ key: "overdue", tone: "danger", days: 14 });
    expect(paymentStatusView(SalePaymentStatus.UNSPECIFIED, "", today)).toBeNull();
  });
});

describe("Terima pembayaran", () => {
  const ctx = { outstanding: 25_000, saleDay: addDays(today, -10), today, needAccount: true };

  it("starts on what is owed, today @CREDIT-16", () => {
    expect(receiveDefaults(25_000, today)).toEqual({ amount: 25_000, day: today, account: null, note: "" });
  });

  it("caps the amount and the date @CREDIT-16", () => {
    const ok = { amount: 10_000, day: today, account: "a1", note: "" };
    expect(checkReceivePayment(ok, ctx)).toEqual({});
    expect(checkReceivePayment({ ...ok, amount: 0 }, ctx).amount).toEqual({ key: "amountRequired" });
    expect(checkReceivePayment({ ...ok, amount: 25_001 }, ctx).amount).toEqual({ key: "amountOver", vars: { owed: 25_000 } });
    expect(checkReceivePayment({ ...ok, amount: 25_000 }, ctx)).toEqual({});
    expect(checkReceivePayment({ ...ok, day: addDays(today, 1) }, ctx).day).toEqual({ key: "dayFuture" });
    expect(checkReceivePayment({ ...ok, day: addDays(today, -11) }, ctx).day).toEqual({ key: "dayBeforeSale" });
    expect(checkReceivePayment({ ...ok, day: addDays(today, -10) }, ctx)).toEqual({});
    expect(checkReceivePayment({ ...ok, account: null }, ctx).account).toEqual({ key: "accountRequired" });
    expect(checkReceivePayment({ ...ok, account: null }, { ...ctx, needAccount: false })).toEqual({});
  });
});

describe("Piutang aging", () => {
  it("turns the buckets into labelled rows with their share @CREDIT-17", () => {
    const rows = agingRows([
      { fromDays: 0, toDays: 30, amount: 20_000n, saleCount: 1n },
      { fromDays: 31, toDays: 60, amount: 15_000n, saleCount: 1n },
      { fromDays: 61, toDays: 90, amount: 0n, saleCount: 0n },
      { fromDays: 91, toDays: 0, amount: 15_000n, saleCount: 2n },
    ]);
    expect(rows.map((r) => [r.key, r.vars.from, r.vars.to])).toEqual([
      ["range", 0, 30],
      ["range", 31, 60],
      ["range", 61, 90],
      ["over", 90, 0],
    ]);
    expect(rows.map((r) => r.share)).toEqual([0.4, 0.3, 0, 0.3]);
    expect(rows[3]!.count).toBe(2);
    expect(agingRows([{ fromDays: 0, toDays: 30, amount: 0n, saleCount: 0n }])[0]!.share).toBe(0);
  });
});
