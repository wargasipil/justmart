import { notify } from "../../lib/notify";
import { formatShortDate } from "@wargasipil/san-ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { customerClient } from "../../lib/clients";
import { serverFieldError } from "../../lib/formErrors";
import { useAppTitle } from "../../queries/settings";
import { ReceivePaymentDialog } from "../credit/ReceivePaymentDialog";
import { ymdOfIso } from "../credit/model";
import { useLang } from "../suppliers/format";
import { receiptText, waLink, waPhone } from "./model/orders";
import { RefundDialog } from "./parts/RefundDialog";
import { useRecordShared } from "../history/queries";
import { orderKeys, usePrintReceipt } from "./queries";
import { K, LIST, money, saleMoment } from "./words";

export interface OrderActions {
  open(s: Sale): void;
  print(s: Sale): Promise<void>;
  sendWa(s: Sale): Promise<void>;
  duplicate(s: Sale): void;
  receive(s: Sale): void;
  refund(s: Sale): void;
}

// copyHref opens the cashier with a sale's lines in a new cart.
export const copyHref = (id: string) => `/pos?copy=${encodeURIComponent(id)}`;

// useOrderActions is everything a sale's row and page can do: print the
// receipt on the till's printer, send it on WhatsApp, copy it to the
// cashier, receive a payment on a credit sale, refund (asks the reason).
// `dialogs` is rendered once by the page.
export function useOrderActions(): { actions: OrderActions; dialogs: ReactNode } {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const shop = useAppTitle();
  const print = usePrintReceipt();
  const recordShared = useRecordShared();
  const [dialog, setDialog] = useState<{ kind: "refund" | "receive"; sale: Sale; open: boolean } | null>(null);
  // A Tempo sale's WhatsApp receipt: Uang muka (Rp 0 with none), what is
  // still owed and the due date.
  const creditLines = (s: Sale) => {
    const due = ymdOfIso(s.dueDate);
    return [
      { label: t(`${K}downPayment`), value: money(s.downPayment, lang) },
      { label: t(`${K}owed`), value: money(s.outstanding, lang) },
      ...(due ? [{ label: t(`${K}due`), value: formatShortDate(due, lang) }] : []),
    ];
  };

  const actions: OrderActions = {
    open: (s) => navigate(`${LIST}/${s.id}`),
    print: async (s) => {
      try {
        await print.mutateAsync(s.id);
        notify(t(`${K}printed`, { no: s.saleNo }), "success");
      } catch (err) {
        notify.failed({ title: t(`${K}printFailed`), description: serverFieldError(err).message, error: err });
      }
    },
    sendWa: async (s) => {
      if (!s.customerId) {
        notify(t(`${K}waWalkIn`), "warning", t(`${K}waNoPhoneHint`));
        return;
      }
      const c = (await customerClient.getCustomer({ id: s.customerId }).catch(() => null))?.customer;
      if (!c?.phone || !waPhone(c.phone)) {
        notify(t(`${K}waNoPhone`), "warning", t(`${K}waNoPhoneHint`));
        return;
      }
      const m = saleMoment(s, lang);
      const text = receiptText({
        shop,
        no: s.saleNo,
        when: `${m.date} ${m.time}`,
        lines: s.items.map((i) => ({ name: i.productName, qty: i.qty, unit: i.unitName, total: money(i.lineTotal, lang) })),
        totalLabel: t(`${K}total`),
        total: money(s.total, lang),
        extra: s.isCredit ? creditLines(s) : [],
        thanks: t(`${K}waThanks`),
      });
      window.open(waLink(c.phone, text), "_blank", "noopener");
      // Riwayat: "Struk dikirim lewat WhatsApp" (card HS1), best effort.
      recordShared.mutate({ saleId: s.id, channel: "wa" });
    },
    duplicate: (s) => navigate(copyHref(s.id)),
    receive: (s) => setDialog({ kind: "receive", sale: s, open: true }),
    refund: (s) => setDialog({ kind: "refund", sale: s, open: true }),
  };

  const onOpenChange = ({ open }: { open: boolean }) => {
    setDialog((d) => d && { ...d, open });
    if (!open) void qc.invalidateQueries({ queryKey: orderKeys.all });
  };

  const dialogs = (
    <>
      <RefundDialog sale={dialog?.kind === "refund" ? dialog.sale : null} open={dialog?.kind === "refund" && dialog.open} onOpenChange={onOpenChange} />
      <ReceivePaymentDialog sale={dialog?.kind === "receive" ? dialog.sale : null} open={dialog?.kind === "receive" && dialog.open} onOpenChange={onOpenChange} />
    </>
  );
  return { actions, dialogs };
}
