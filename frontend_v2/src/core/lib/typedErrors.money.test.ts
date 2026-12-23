import { create, type DescMessage, type MessageInitShape, toBinary } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it } from "vitest";

import { CommonErrSchema } from "@gen/error_iface/v1/error_pb";
import { FinanceServiceErrSchema } from "@gen/finance_iface/v1/finance_pb";
import { PurchaseOrderServiceErrSchema } from "@gen/purchasing_iface/v1/order_pb";
import { PurchasePaymentServiceErrSchema } from "@gen/purchasing_iface/v1/payment_pb";
import { PurchaseReceiptServiceErrSchema } from "@gen/purchasing_iface/v1/receipt_pb";
import { PurchaseReturnServiceErrSchema } from "@gen/purchasing_iface/v1/return_pb";

import { describeError } from "./errors";
import { serverFieldError } from "./formErrors";
import i18n from "./i18n";

// Card E4: restock, supplier payments, Kas & bank, Tutup buku, Aset tetap,
// Pajak and Laporan refusals read as sentences with their data, in id and en.

function wireError<D extends DescMessage>(token: string, code: Code, desc: D, init: MessageInitShape<D>): ConnectError {
  const err = new ConnectError(token, code);
  err.details.push({ type: desc.typeName, value: toBinary(desc, create(desc, init)) });
  return err;
}

const unix = (y: number, m: number, d: number) => BigInt(Math.floor(new Date(y, m - 1, d).getTime() / 1000));
const sp = (s: string) => s.replace(/\s/g, " ");

describe("typed errors: purchasing and money", () => {
  it("restock refusals name the order, the line, the unit and what remains @ERR-38", async () => {
    const exceeds = wireError("purchasing.receive_exceeds_remaining", Code.FailedPrecondition, PurchaseReceiptServiceErrSchema, {
      error: {
        case: "exceedsRemaining",
        value: { purchaseOrderItemId: "i", productId: "p", productName: "Amoxicillin 500", unitName: "box", requested: 3n, remaining: 2n },
      },
    });
    const notReceivable = wireError("purchasing.po_not_receivable", Code.FailedPrecondition, PurchaseReceiptServiceErrSchema, {
      error: { case: "notReceivable", value: { purchaseOrderId: "o", poNo: "PO-2026-0007", status: "DRAFT" } },
    });
    const lot = wireError("purchasing.receipt_lot_consumed", Code.FailedPrecondition, PurchaseReceiptServiceErrSchema, {
      error: { case: "lotConsumed", value: { receiptId: "r", receiptNo: "RCV-2026-0003", productName: "Amoxicillin 500", batchNumber: "AMX-1" } },
    });
    const notEditable = wireError("purchasing.not_editable", Code.FailedPrecondition, PurchaseOrderServiceErrSchema, {
      error: { case: "notEditable", value: { purchaseOrderId: "o", poNo: "PO-2026-0007", status: "PARTIALLY_RECEIVED" } },
    });
    const dup = wireError("purchasing.duplicate_line", Code.InvalidArgument, PurchaseReturnServiceErrSchema, {
      error: { case: "duplicateLine", value: { purchaseReceiptItemId: "x", productName: "Amoxicillin 500" } },
    });
    const overpay = wireError("purchasing.overpay", Code.FailedPrecondition, PurchasePaymentServiceErrSchema, {
      error: { case: "overpay", value: { purchaseOrderId: "o", poNo: "PO-2026-0007", requestedAmount: 300000n, outstandingAmount: 250000n } },
    });
    const supplierRequired = wireError("purchasing.supplier_required", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "supplier_id", rule: "required" } },
    });

    await i18n.changeLanguage("id");
    expect(describeError(exceeds)).toBe("Amoxicillin 500: diterima 3 box, padahal sisa yang belum datang tinggal 2 box.");
    expect(describeError(notReceivable)).toBe("Restok PO-2026-0007 sedang draf; barang hanya bisa diterima dari restok yang sudah dikirim.");
    expect(describeError(lot)).toContain("lot AMX-1 Amoxicillin 500 sudah terpakai");
    expect(describeError(notEditable)).toBe("Restok PO-2026-0007 sudah diterima sebagian dan tidak bisa diubah lagi.");
    expect(describeError(dup)).toBe("Amoxicillin 500 muncul dua kali di retur ini.");
    // overpay carries no field: the token's field (amount) is kept.
    expect(sp(serverFieldError(overpay).message)).toBe("Pembayaran Rp 300.000 melebihi sisa utang restok PO-2026-0007 (Rp 250.000).");
    expect(serverFieldError(overpay).field).toBe("amount");
    expect(serverFieldError(supplierRequired)).toEqual({ field: "supplierId", message: "Pemasok wajib diisi" });

    await i18n.changeLanguage("en");
    expect(describeError(exceeds)).toBe("Amoxicillin 500: receiving 3 box, but only 2 box are still to come.");
    expect(describeError(notEditable)).toBe("Restock PO-2026-0007 is already partly received and can no longer be edited.");
    await i18n.changeLanguage("id");
  });

  it("Keuangan refusals name the account, the closing day and the kinds @ERR-38", async () => {
    const closed = wireError("finance.period_closed", Code.FailedPrecondition, FinanceServiceErrSchema, {
      error: { case: "periodClosed", value: { closedThroughUnix: unix(2026, 11, 30), dateUnix: unix(2026, 11, 20) } },
    });
    const inUse = wireError("finance.account_in_use", Code.FailedPrecondition, FinanceServiceErrSchema, {
      error: { case: "accountInUse", value: { accountId: "a", accountName: "BCA", warehouseNames: ["Gudang Utama", "Toko Depan"] } },
    });
    const kind = wireError("finance.category_kind_mismatch", Code.InvalidArgument, FinanceServiceErrSchema, {
      error: { case: "categoryKindMismatch", value: { field: "category_id", categoryId: "c", categoryName: "Lain-lain", categoryKind: "INCOME", wantedKind: "EXPENSE" } },
    });
    const balance = wireError("finance.balance_not_zero", Code.FailedPrecondition, FinanceServiceErrSchema, {
      error: { case: "balanceNotZero", value: { accountId: "a", accountName: "Kas Toko", balanceAmount: 50000n } },
    });
    const tax = wireError("finance.tax_overpaid", Code.FailedPrecondition, FinanceServiceErrSchema, {
      error: { case: "taxOverpaid", value: { field: "amount", periodMonthUnix: unix(2026, 11, 1), owedAmount: 0n, requestedAmount: 5000n } },
    });
    const future = wireError("finance.date_in_future", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "date", rule: "not_future", value: "2026-12-31" } },
    });
    const year = wireError("statement.year_invalid", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "year", rule: "range", min: 2000n, max: 2026n } },
    });
    const range = wireError("statement.range_too_long", Code.InvalidArgument, CommonErrSchema, {
      error: { case: "invalidField", value: { field: "period", rule: "max_days", max: 366n } },
    });

    await i18n.changeLanguage("id");
    expect(describeError(closed)).toBe(
      "Buku sudah ditutup sampai 30 Nov 2026. Tanggal 20 Nov 2026 tidak bisa dicatat; pilih tanggal sesudahnya atau buka buku dulu.",
    );
    // period_closed carries no field: the token's field (date) is kept.
    expect(serverFieldError(closed).field).toBe("date");
    expect(describeError(inUse)).toContain("gudang Gudang Utama, Toko Depan");
    expect(serverFieldError(kind)).toEqual({ field: "categoryId", message: "Kategori Lain-lain adalah kategori pemasukan, bukan pengeluaran." });
    expect(sp(describeError(balance))).toBe("Akun Kas Toko masih bersaldo Rp 50.000. Kosongkan saldonya dulu sebelum diarsipkan.");
    expect(sp(describeError(tax))).toBe("Pajak November 2026 yang belum dibayar tinggal Rp 0; pembayaran Rp 5.000 terlalu besar.");
    expect(serverFieldError(future)).toEqual({ field: "date", message: "Tanggal tidak boleh tanggal yang akan datang" });
    expect(describeError(year)).toBe("Tahun harus antara 2000 sampai 2026");
    expect(describeError(range)).toBe("Periode paling panjang 366 hari");

    await i18n.changeLanguage("en");
    expect(describeError(closed)).toBe(
      "The books are closed through Nov 30, 2026. Nov 20, 2026 cannot be posted; pick a later date or reopen the books.",
    );
    expect(serverFieldError(kind).message).toBe("Category Lain-lain is an income category, not expense.");
    await i18n.changeLanguage("id");
  });
});
