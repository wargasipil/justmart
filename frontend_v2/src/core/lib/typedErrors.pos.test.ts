import { create, type DescMessage, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { SaleServiceErrSchema } from "@gen/pos_iface/v1/sale_pb";
import { ShiftServiceErrSchema } from "@gen/pos_iface/v1/shift_pb";
import { PrescriptionServiceErrSchema } from "@gen/prescription_iface/v1/prescription_pb";

import { describeError } from "./errors";
import { serverFieldError } from "./formErrors";
import i18n from "./i18n";
import { rxErrorsOfServerField } from "./rx";

// Card E2: the POS / sales refusals (SaleServiceErr, ShiftServiceErr,
// PrescriptionServiceErr and the shared cases they use) read as sentences
// with their data, in id and en.

function wireError<D extends DescMessage>(token: string, code: Code, desc: D, init: MessageInitShape<D>): ConnectError {
  const err = new ConnectError(token, code);
  err.details.push({ type: desc.typeName, value: toBinary(desc, create(desc, init)) });
  return err;
}

// A shop-local calendar day as the server sends it (local midnight, seconds).
const day = (y: number, m: number, d: number) => BigInt(Math.floor(new Date(y, m - 1, d).getTime() / 1000));

describe("typed errors: POS and sales", () => {
  it("short stock, expired stock, prescription, refund window and money read with their data @ERR-21", async () => {
    const short = wireError("sale.insufficient_stock", Code.FailedPrecondition, CommonErrSchema, {
      error: { case: "insufficientStock", value: { productId: "p", productName: "Paracetamol 500", unitName: "strip", available: 3n, requested: 5n } },
    });
    const expired = wireError("sale.stock_expired", Code.FailedPrecondition, SaleServiceErrSchema, {
      error: {
        case: "stockExpired",
        value: { productId: "p", productName: "Amoxicillin", unitName: "strip", expired: 3n, available: 2n, requested: 4n, expiredOnUnix: day(2026, 12, 20) },
      },
    });
    const rx = wireError("sale.rx_required", Code.FailedPrecondition, SaleServiceErrSchema, {
      error: { case: "rxRequired", value: { productId: "p", productName: "Amoxicillin 500" } },
    });
    const rxGone = wireError("sale.rx_not_active", Code.FailedPrecondition, SaleServiceErrSchema, {
      error: { case: "rxNotActive", value: { prescriptionId: "r", rxNo: "RX-2026-0007", status: "EXPIRED", expiresUnix: day(2026, 12, 1) } },
    });
    const late = wireError("sale.refund_window_passed", Code.FailedPrecondition, SaleServiceErrSchema, {
      error: {
        case: "refundWindowPassed",
        value: { saleId: "s", saleNo: "INV-2026-0042", windowDays: 7, completedUnix: day(2026, 12, 1), deadlineUnix: day(2026, 12, 8) },
      },
    });
    const low = wireError("sale.paid_too_low", Code.InvalidArgument, SaleServiceErrSchema, {
      error: { case: "paidTooLow", value: { paidAmount: 15000n, dueAmount: 20000n } },
    });
    const done = wireError("sale.not_draft", Code.FailedPrecondition, SaleServiceErrSchema, {
      error: { case: "notDraft", value: { saleId: "s", saleNo: "INV-2026-0042", status: "COMPLETED" } },
    });

    await i18n.changeLanguage("id");
    expect(describeError(short)).toBe("Stok Paracetamol 500 tinggal 3 strip, diminta 5 strip");
    expect(describeError(expired)).toBe(
      "Stok Amoxicillin tinggal 2 strip yang bisa dijual; 3 strip lagi sudah kedaluwarsa (20 Des 2026). Diminta 4 strip. Catat penghapusan stoknya atau perbaiki tanggal kedaluwarsanya.",
    );
    expect(describeError(rx)).toBe("Amoxicillin 500 wajib dengan resep. Lampirkan resep dulu.");
    expect(describeError(rxGone)).toBe("Resep RX-2026-0007 tidak berlaku lagi (kedaluwarsa, berlaku sampai 1 Des 2026)");
    expect(describeError(late)).toBe(
      "Batas pengembalian sudah lewat: INV-2026-0042 selesai 1 Des 2026, pengembalian hanya sampai 8 Des 2026 (7 hari)",
    );
    const rp = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
    expect(describeError(low)).toBe(`Uang diterima ${rp(15000)} kurang dari ${rp(20000)}`);
    expect(describeError(done)).toBe("Transaksi ini sudah selesai, tidak bisa diubah lagi");

    await i18n.changeLanguage("en");
    expect(describeError(short)).toBe("Only 3 strip of Paracetamol 500 left, 5 strip asked");
    expect(describeError(rx)).toBe("Amoxicillin 500 needs a prescription. Attach one first.");
    expect(describeError(late)).toBe(
      "The refund window has passed: INV-2026-0042 was completed Dec 1, 2026, refunds were possible until Dec 8, 2026 (7 days)",
    );
    expect(describeError(done)).toBe("This sale is already completed and cannot be changed");
    await i18n.changeLanguage("id");
  });

  it("shift, prescription and field errors land on their field @ERR-21", async () => {
    await i18n.changeLanguage("id");
    const busy = wireError("shift.drawer_busy", Code.AlreadyExists, ShiftServiceErrSchema, {
      error: { case: "drawerBusy", value: { drawerId: "d", drawerName: "Laci 1", cashierName: "Ani", openedUnix: day(2026, 12, 23) } },
    });
    expect(describeError(busy)).toBe("Laci 1 sedang dibuka oleh Ani sejak 23 Des 2026");

    const amount = wireError("shift.amount_invalid", Code.InvalidArgument, ShiftServiceErrSchema, {
      error: { case: "amountInvalid", value: { field: "amount", minAmount: 1n, maxAmount: 10_000_000_000n } },
    });
    expect(serverFieldError(amount).field).toBe("amount");

    const name = wireError("customer.name_required", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "name", rule: "required" } },
    });
    expect(serverFieldError(name)).toEqual({ field: "name", message: "Nama wajib diisi" });

    const long = wireError("sale.order_name_too_long", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "order_name", rule: "max_len", max: 60n } },
    });
    expect(serverFieldError(long)).toEqual({ field: "orderName", message: "Nama pesanan paling panjang 60 karakter" });

    // A typed case without a field keeps the catalog's field for its token.
    const future = wireError("sale.paid_on_future", Code.InvalidArgument, SaleServiceErrSchema, {
      error: { case: "paidOnFuture", value: { paidOnUnix: day(2027, 1, 5) } },
    });
    expect(serverFieldError(future)).toEqual({ field: "paidOn", message: "Tanggal bayar 5 Jan 2027 belum terjadi" });

    const dispensed = wireError("prescription.already_dispensed", Code.FailedPrecondition, PrescriptionServiceErrSchema, {
      error: { case: "alreadyDispensed", value: { prescriptionId: "r", rxNo: "RX-2026-0007" } },
    });
    expect(describeError(dispensed)).toBe("Resep RX-2026-0007 sudah ditebus sebagian, jadi tidak bisa diubah lagi");

    // The prescription form marks its own input for a refused field.
    const doctor = wireError("prescription.issuer_required", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "issuer_name", rule: "required" } },
    });
    expect(rxErrorsOfServerField(serverFieldError(doctor).field)).toEqual({ lines: {}, doctor: true });
    const until = wireError("prescription.date_invalid", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "expires_at", rule: "date", value: "2026-13-40" } },
    });
    expect(rxErrorsOfServerField(serverFieldError(until).field)).toEqual({ lines: {}, until: true });
    expect(rxErrorsOfServerField(undefined)).toEqual({ lines: {} });

    await i18n.changeLanguage("en");
    expect(describeError(busy)).toBe("Laci 1 is open by Ani since Dec 23, 2026");
    expect(serverFieldError(long).message).toBe("Order name must be at most 60 characters");
    await i18n.changeLanguage("id");
  });
});
