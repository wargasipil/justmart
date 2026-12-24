import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";

import { ReceiptShareChannel } from "@gen/pos_iface/v1/sale_pb";

import { purchaseOrderClient, purchaseReturnClient, saleClient } from "../../lib/clients";

// A document's Riwayat (card HS1). The keys sit under each document's own
// root ("purchasing", "orders"), so whatever refreshes the document after an
// action refreshes its history too.

export const HISTORY_PAGE = 20;

export type DocKind = "po" | "sale" | "return";

const rootOf: Record<DocKind, string> = { po: "purchasing", sale: "orders", return: "purchasing" };

export const historyKey = (kind: DocKind, id: string, page: number) => [rootOf[kind], "history", kind, id, page] as const;

async function fetchPage(kind: DocKind, id: string, page: number) {
  const req = { limit: HISTORY_PAGE, offset: page * HISTORY_PAGE };
  switch (kind) {
    case "po":
      return purchaseOrderClient.listPurchaseOrderEvents({ purchaseOrderId: id, ...req });
    case "return":
      return purchaseReturnClient.listPurchaseReturnEvents({ purchaseReturnId: id, ...req });
    default:
      return saleClient.listSaleEvents({ saleId: id, ...req });
  }
}

// useHistory: one page (0-based) of a document's events, newest first.
export function useHistory(kind: DocKind, id: string, page = 0) {
  return useQuery({
    queryKey: historyKey(kind, id, page),
    queryFn: async () => {
      const res = await fetchPage(kind, id, page);
      return { events: res.events, total: res.total };
    },
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}

// useRecordShared logs a receipt the browser handed out itself (Kirim WA, a
// browser print) on the order's Riwayat. Best effort: a failure here must
// never get in the way of the receipt itself.
export function useRecordShared() {
  return useMutation({
    mutationFn: (v: { saleId: string; channel: "wa" | "print" }) =>
      saleClient.recordReceiptShared({
        saleId: v.saleId,
        channel: v.channel === "wa" ? ReceiptShareChannel.WHATSAPP : ReceiptShareChannel.BROWSER_PRINT,
      }),
    meta: { silentError: true },
  });
}
