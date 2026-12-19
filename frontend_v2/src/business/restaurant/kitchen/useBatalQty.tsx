import { Button, Flex, Input, Stack, Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";

import type { SaleItem } from "@gen/pos_iface/v1/sale_pb";

import { saleClient } from "../../../core/lib/clients";
import type { usePosCart } from "../../../core/routes/pos/usePosCart";
import { MK, VOID_REASONS } from "./model";

type Cart = Pick<ReturnType<typeof usePosCart>, "changeQty" | "change">;

interface Pending {
  item: SaleItem;
  qty: number;
}

// useBatalQty wraps a bill line's qty change (Kasir resto, a table's bill):
// lowering or removing a dish the kitchen already had (fired_qty) first asks
// "Batalkan di dapur?" with a reason (optional, quick chips); the server
// then writes the BATAL ticket and the void log entry (card R8: anyone may,
// by San's decision). Anything else goes straight to the cart.
export function useBatalQty(cart: Cart) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const onQty = useCallback(
    (item: SaleItem, qty: number) => {
      if (qty < item.firedQty) {
        setReason("");
        setPending({ item, qty });
        return;
      }
      void cart.changeQty(item.id, qty);
    },
    [cart],
  );
  const submit = async () => {
    if (!pending) return true;
    const { item, qty } = pending;
    const ok = await cart.change((s) =>
      qty <= 0
        ? saleClient.removeItem({ saleId: s.id, itemId: item.id, reason })
        : saleClient.setItemQuantity({ saleId: s.id, itemId: item.id, qty, reason }),
    );
    if (ok) setPending(null);
    return ok;
  };
  const off = pending ? pending.item.firedQty - Math.max(0, pending.qty) : 0;
  const dialog = (
    <FormDialog
      open={pending !== null}
      onOpenChange={({ open }) => !open && setPending(null)}
      title={t(`${MK}batalTitle`)}
      description={pending ? t(`${MK}batalText`, { n: off, name: pending.item.productName || "" }) : undefined}
      saveLabel={t(`${MK}batalSave`)}
      cancelLabel={t(`${MK}batalKeep`)}
      size="sm"
      onSubmit={submit}
      data-testid="batal-dialog"
    >
      <Stack gap="3">
        <Flex gap="2" wrap="wrap">
          {VOID_REASONS.map((r) => {
            const text = t(`${MK}reasons.${r}`);
            return (
              <Button key={r} size="xs" variant={reason === text ? "solid" : "outline"} colorPalette="brand" onClick={() => setReason(text)} data-testid={`batal-reason-${r}`}>
                {text}
              </Button>
            );
          })}
        </Flex>
        <Input value={reason} maxLength={140} placeholder={t(`${MK}reasonPlaceholder`)} aria-label={t(`${MK}reasonLabel`)} onChange={(e) => setReason(e.currentTarget.value)} data-testid="batal-reason" />
        <Text textStyle="xs" color="ink.muted">
          {t(`${MK}batalHelp`)}
        </Text>
      </Stack>
    </FormDialog>
  );
  return { onQty, dialog };
}
