import { Field, Stack, Switch, Text, Textarea } from "@chakra-ui/react";
import { FormDialog, formatMoney } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { serverFieldError } from "../../../lib/formErrors";
import { useLang } from "../../suppliers/format";
import { useRefund } from "../queries";

const K = "v2.orders.";

export interface RefundDialogProps {
  sale: Sale | null;
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
}

// RefundDialog refunds a finished sale (the red Refund in "..."): the reason,
// required, and whether the goods go back into stock (on by default; off for
// damaged or opened packs). A credit sale gives back only what was paid.
export function RefundDialog({ sale, open, onOpenChange }: RefundDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const refund = useRefund();
  const [error, setError] = useState("");
  const [restock, setRestock] = useState(true);
  const credit = !!sale?.isCredit;
  return (
    <FormDialog
      open={open}
      onOpenChange={(d) => {
        if (!d.open) {
          setError("");
          setRestock(true);
        }
        onOpenChange(d);
      }}
      title={sale ? t(`${K}refundTitle`, { no: sale.saleNo }) : ""}
      description={
        sale
          ? credit
            ? t(`${K}refundTextCredit`, { paid: formatMoney(Number(sale.settledAmount), lang) })
            : t(`${K}refundText`, { total: formatMoney(Number(sale.total), lang) })
          : undefined
      }
      saveLabel={t(`${K}refundSave`)}
      data-testid="refund-dialog"
      onSubmit={async ({ data }) => {
        const reason = String(data.get("reason") ?? "").trim();
        if (!reason) {
          setError(t(`${K}refundRequired`));
          return false;
        }
        if (!sale) return false;
        try {
          await refund.mutateAsync({ saleId: sale.id, reason, restock, warehouseId: sale.warehouseId });
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
        notify(t(`${K}refundDone`, { no: sale.saleNo }), "success");
      }}
    >
      <Stack gap="4">
        <Field.Root required invalid={!!error}>
          <Field.Label>
            {t(`${K}refundReason`)}
            <Field.RequiredIndicator />
          </Field.Label>
          <Textarea name="reason" rows={3} placeholder={t(`${K}refundPlaceholder`)} onChange={() => setError("")} data-testid="refund-reason" />
          <Field.ErrorText>{error}</Field.ErrorText>
        </Field.Root>
        <Switch.Root checked={restock} onCheckedChange={({ checked }) => setRestock(checked)} colorPalette="brand">
          <Switch.HiddenInput />
          <Switch.Control />
          <Switch.Label>
            <Text>{t(`${K}restock`)}</Text>
            <Text textStyle="xs" color="ink.muted" fontWeight="normal">
              {t(`${K}restockHint`)}
            </Text>
          </Switch.Label>
        </Switch.Root>
      </Stack>
    </FormDialog>
  );
}
