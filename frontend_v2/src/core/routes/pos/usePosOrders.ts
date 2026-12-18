import { notify } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { PaymentSource, type Sale } from "@gen/pos_iface/v1/sale_pb";
import { CounterFlow } from "@gen/settings_iface/v1/settings_pb";

import type { PackFeatures } from "../../pack/types";
import { tenderRequest, type TenderDraft } from "./model/tenders";
import type { OpenOrdersProps } from "./parts/CartPanel";
import { type OrderTab, queueLabel } from "./parts/OpenOrders";
import { useCheckoutSettings, useOpenOrders } from "./queries";
import type { PosCart } from "./usePosCart";
import type { PosPayment } from "./usePosPayment";
import { K } from "./words";

export interface PosOrdersHooks {
  // after an order went to the kitchen (the till moves on to a new cart)
  onSent(): void;
  // after a split bill was paid (the result window)
  onPaid(sale: Sale): void;
}

// usePosOrders is the till's restaurant checkout (card R3), driven by the
// pack's features: Bagi bayar (features.splitPayment: the split dialog and
// CompleteSale's tenders) and, with features.openOrders and the shop's
// counter flow on Bayar nanti, Kirim ke dapur and the Belum bayar tab.
export function usePosOrders(cart: PosCart, pay: PosPayment, features: PackFeatures, hooks: PosOrdersHooks) {
  const { t } = useTranslation();
  const { sale } = cart;
  const checkoutQ = useCheckoutSettings(!!features.openOrders);
  const payLater = !!features.openOrders && checkoutQ.data?.counterFlow === CounterFlow.PAY_LATER;
  const openQ = useOpenOrders(payLater);
  const [tab, setTab] = useState<OrderTab>("new");
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitting, setSplitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!payLater) return;
    const h = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(h);
  }, [payLater]);
  // The name field follows the order in the till (an opened order shows its own).
  useEffect(() => {
    setName(sale?.orderName ?? "");
  }, [sale?.id, sale?.orderName]);

  const send = async () => {
    if (!sale || sale.items.length === 0 || sending) return;
    setSending(true);
    try {
      const sent = await cart.send(name.trim());
      if (!sent) return;
      notify(t(`${K}open.sent`, { no: queueLabel(sent.queueNo) }), "success");
      setName("");
      pay.reset();
      hooks.onSent();
      await cart.ensureSale();
    } finally {
      setSending(false);
    }
  };
  const openOrder = async (o: Sale) => {
    if (!(await cart.open(o.id))) {
      notify(t(`${K}open.busy`), "warning");
      return;
    }
    pay.reset();
    setTab("new");
  };
  const paySplit = async (parts: TenderDraft[]) => {
    setSplitting(true);
    try {
      const finished = await cart.complete(PaymentSource.UNSPECIFIED, 0n, undefined, tenderRequest(parts));
      if (!finished) return;
      setSplitOpen(false);
      pay.reset();
      hooks.onPaid(finished);
    } finally {
      setSplitting(false);
    }
  };

  const panel: OpenOrdersProps | undefined = payLater
    ? {
        tab,
        onTab: setTab,
        orders: openQ.data?.rows ?? [],
        now,
        onOpen: (o) => void openOrder(o),
        name,
        onName: setName,
        onSend: () => void send(),
        sending,
      }
    : undefined;

  return {
    // sendsFirst: F8 / the main button sends the order in the till instead of paying it.
    sendsFirst: payLater && !!sale && sale.sentAt === 0n,
    send,
    panel,
    split: features.splitPayment ? () => setSplitOpen(true) : undefined,
    splitDialog: { open: splitOpen, paying: splitting, onClose: () => setSplitOpen(false), onPay: (parts: TenderDraft[]) => void paySplit(parts) },
  };
}
