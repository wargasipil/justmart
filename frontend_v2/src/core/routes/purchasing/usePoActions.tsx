import { Field, Stack, Text, Textarea } from "@chakra-ui/react";
import { confirm } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { serverFieldError } from "../../lib/formErrors";
import { PayDialog } from "../suppliers/parts/PayDialog";
import { useSupplier } from "../suppliers/queries";
import { CancelReceiptDialog } from "./parts/CancelReceiptDialog";
import { ClosePoDialog } from "./parts/ClosePoDialog";
import { ReceiveDialog } from "./parts/ReceiveDialog";
import { useInvalidatePurchasing, useSendPo, useVoidPo } from "./queries";
import { K, LIST } from "./words";

export interface PoActions {
  open(o: PurchaseOrder): void;
  send(o: PurchaseOrder): void;
  receive(o: PurchaseOrder): void;
  pay(o: PurchaseOrder): void;
  edit(o: PurchaseOrder): void;
  duplicate(o: PurchaseOrder): void;
  print(o: PurchaseOrder): void;
  returnGoods(o: PurchaseOrder): void;
  cancel(o: PurchaseOrder): void;
  close(o: PurchaseOrder): void;
  cancelReceipt(o: PurchaseOrder, receiptId: string, receiptNo: string): void;
}

interface Open {
  kind: "receive" | "pay" | "cancelReceipt" | "close";
  o: PurchaseOrder;
  receiptId?: string;
  receiptNo?: string;
  // n gives the dialog a new key each time it opens, so it starts afresh.
  n: number;
}

// PayFor mounts the supplier page's Pay dialog (Kas & bank account + date,
// PayPurchase on this one order) once the order's supplier is loaded.
function PayFor({ o, open, onOpenChange }: { o: PurchaseOrder; open: boolean; onOpenChange(d: { open: boolean }): void }) {
  const s = useSupplier(o.supplierId).data;
  if (!s) return null;
  return <PayDialog open={open} onOpenChange={onOpenChange} s={s} poId={o.id} />;
}

// usePoActions is everything a restock order's row and page can do: send
// (straight away, with a toast), cancel (asks first), edit / duplicate (the
// form page), print (the order's page through the browser), and the dialogs
// Terima barang, Bayar, Retur barang and Batalkan penerimaan. `dialogs` is
// rendered once by the page.
export function usePoActions(): { actions: PoActions; dialogs: ReactNode } {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const sendPo = useSendPo();
  const voidPo = useVoidPo();
  const invalidate = useInvalidatePurchasing();
  const [shown, setShown] = useState<(Open & { open: boolean }) | null>(null);
  const show = (kind: Open["kind"], o: PurchaseOrder, extra: Partial<Open> = {}) =>
    setShown((d) => ({ kind, o, ...extra, open: true, n: (d?.n ?? 0) + 1 }));
  const onOpenChange = ({ open }: { open: boolean }) => {
    setShown((d) => d && { ...d, open });
    // A payment goes through the supplier page's mutation: refresh ours too.
    if (!open && shown?.kind === "pay") void invalidate();
  };

  const actions: PoActions = {
    open: (o) => navigate(`${LIST}/${o.id}`),
    send: async (o) => {
      try {
        await sendPo.mutateAsync(o.id);
        notify(t(`${K}sent`, { no: o.poNo }), "success");
      } catch (err) {
        notify.failed({ title: t(`${K}sendFailed`, { no: o.poNo }), description: serverFieldError(err).message, error: err });
      }
    },
    receive: (o) => show("receive", o),
    pay: (o) => show("pay", o),
    edit: (o) => navigate(`${LIST}/${o.id}/edit`),
    duplicate: (o) => navigate(`${LIST}/new?from=${o.id}`),
    print: (o) => {
      navigate(`${LIST}/${o.id}`);
      setTimeout(() => window.print(), 400);
    },
    // Retur barang opens the supplier return form with this order's
    // delivered lots (card RT2: one return model for both).
    returnGoods: (o) => navigate(`/supplier-returns/new?${new URLSearchParams({ po: o.id, wh: o.warehouseId, no: o.poNo }).toString()}`),
    cancel: async (o) => {
      // The reason (optional) goes into the order's Riwayat (card HS1).
      let reason = "";
      const ok = await confirm({
        title: t(`${K}cancelTitle`, { no: o.poNo }),
        description: (
          <Stack gap="3">
            <Text>{t(`${K}cancelText`)}</Text>
            <Field.Root>
              <Field.Label>{t(`${K}cancelReason`)}</Field.Label>
              <Textarea rows={2} data-testid="cancel-reason" onChange={(e) => (reason = e.target.value)} />
            </Field.Root>
          </Stack>
        ),
        confirmLabel: t(`${K}act.cancel`),
        cancelLabel: t(`${K}keep`),
        destructive: true,
        onConfirm: async () => {
          try {
            await voidPo.mutateAsync({ id: o.id, reason: reason.trim() });
          } catch (err) {
            throw new Error(serverFieldError(err).message);
          }
        },
      });
      if (ok) notify(t(`${K}cancelled`, { no: o.poNo }), "success");
    },
    // Tutup PO (card BF2): the rest is no longer expected, the bill becomes
    // what came in (ClosePoDialog, a reason is required).
    close: (o) => show("close", o),
    cancelReceipt: (o, receiptId, receiptNo) => show("cancelReceipt", o, { receiptId, receiptNo }),
  };

  const d = shown;
  const dialogs = d ? (
    d.kind === "receive" ? (
      <ReceiveDialog key={`r${d.n}`} o={d.o} open={d.open} onOpenChange={onOpenChange} />
    ) : d.kind === "pay" ? (
      <PayFor key={`p${d.n}`} o={d.o} open={d.open} onOpenChange={onOpenChange} />
    ) : d.kind === "close" ? (
      <ClosePoDialog key={`x${d.n}`} o={d.o} open={d.open} onOpenChange={onOpenChange} />
    ) : (
      <CancelReceiptDialog
        key={`c${d.n}`}
        o={d.o}
        receiptId={d.receiptId ?? ""}
        receiptNo={d.receiptNo ?? ""}
        open={d.open}
        onOpenChange={onOpenChange}
      />
    )
  ) : null;

  return { actions, dialogs };
}
