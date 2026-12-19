import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { type ReceiveSalePaymentRequestSchema, SalePaymentStatus } from "@gen/pos_iface/v1/sale_pb";

import { saleClient } from "../../lib/clients";
import { moneyKeys } from "../cashBank/queries";
import { PAGE_SIZE } from "../suppliers/format";
import { activeWarehouseId } from "../../lib/warehouse";
import { tillShiftId } from "../shifts/queries";

// Credit sales' server state; every key starts with "credit". A received
// payment also moves money (Keuangan posts it from an event a moment later),
// so the money pages' keys are refreshed too.

export const creditKeys = {
  all: ["credit"] as const,
  summary: (customerId: string) => ["credit", "summary", customerId] as const,
  open: (customerId: string, page: number) => ["credit", "open", customerId, page] as const,
};

// useCustomerReceivables: what one customer still owes, its aging and the
// overdue part (GetReceivablesSummary; OWNER + PHARMACIST).
export function useCustomerReceivables(customerId: string, enabled: boolean) {
  return useQuery({
    queryKey: creditKeys.summary(customerId),
    queryFn: () => saleClient.getReceivablesSummary({ customerId, limit: 1 }),
    enabled: enabled && !!customerId,
  });
}

// useCustomerOpenSales: the customer's credit sales with money still owed
// (overdue ones included), newest first, paged by the server.
export function useCustomerOpenSales(customerId: string, page: number, enabled: boolean) {
  return useQuery({
    queryKey: creditKeys.open(customerId, page),
    queryFn: async () => {
      const res = await saleClient.listSales({
        customerId,
        paymentStatus: SalePaymentStatus.UNPAID,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      return { rows: res.sales, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: enabled && !!customerId,
  });
}

// useReceiveSalePayment records money received on a credit sale; the dialog
// shows the failure on its fields, so no global toast.
export function useReceiveSalePayment() {
  const qc = useQueryClient();
  return useMutation({
    // Taken at this PC's drawer when its shift is open (Buka / Tutup kasir, R4).
    mutationFn: async (req: MessageInitShape<typeof ReceiveSalePaymentRequestSchema>) =>
      (await saleClient.receiveSalePayment({ ...req, shiftId: await tillShiftId(activeWarehouseId()) })).sale!,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: creditKeys.all });
      void qc.invalidateQueries({ queryKey: moneyKeys.all });
      // Keuangan books it from the event a moment later: read again then.
      setTimeout(() => void qc.invalidateQueries({ queryKey: moneyKeys.all }), 2_000);
    },
    meta: { silentError: true },
  });
}
