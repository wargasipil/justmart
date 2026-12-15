import { SalePaymentStatus, type Sale } from "../../gen/pos_iface/v1/sale_pb";

// Credit sales ("Tempo / Belum lunas"): the payment status of a completed sale
// as an i18n key under `credit.status.*` and a badge palette. UNSPECIFIED
// (draft, voided, refunded) has no payment badge: the order status says it.

export function paymentStatusKey(s: SalePaymentStatus): string | null {
  switch (s) {
    case SalePaymentStatus.PAID:
      return "paid";
    case SalePaymentStatus.UNPAID:
      return "unpaid";
    case SalePaymentStatus.OVERDUE:
      return "overdue";
    default:
      return null;
  }
}

export const PAYMENT_STATUS_PALETTE: Record<number, string> = {
  [SalePaymentStatus.PAID]: "green",
  [SalePaymentStatus.UNPAID]: "orange",
  [SalePaymentStatus.OVERDUE]: "red",
};

/** A sale's payment badge is worth showing: only credit sales carry one. */
export function showsPaymentBadge(sale: Pick<Sale, "isCredit" | "paymentStatus">): boolean {
  return sale.isCredit && paymentStatusKey(sale.paymentStatus) !== null;
}
