import { chakra, Field, Flex, Input, Text } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { errorCode } from "../../../lib/errors";
import { isNoExpiryDay } from "../../../lib/expiry";
import { serverFieldError } from "../../../lib/formErrors";
import { useCancelReceipt, useReceipts } from "../queries";
import { dayText, K, num, useLang } from "../words";

export interface CancelReceiptDialogProps {
  o: PurchaseOrder;
  receiptId: string;
  receiptNo: string;
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
}

// CancelReceiptDialog undoes a delivery recorded by mistake (CancelReceipt):
// its stock leaves the warehouse and the order opens again, as if it never
// came. Only while none of that stock was used; goods that really go back are
// a return. A reason is required and kept on the receipt.
export function CancelReceiptDialog({ o, receiptId, receiptNo, open, onOpenChange }: CancelReceiptDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const cancel = useCancelReceipt();
  // The lots this delivery made, the stock that leaves the warehouse.
  const receipt = useReceipts(open ? o.id : "").data?.find((r) => r.id === receiptId);
  const names = new Map(o.items.map((it) => [it.id, it.productName]));
  const [reason, setReason] = useState("");
  const [error, setError] = useState(false);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t("purchasing.cancel.title")}
      description={receiptNo}
      saveLabel={t("purchasing.cancel.confirm")}
      cancelLabel={t(`${K}keep`)}
      onSubmit={async () => {
        if (!reason.trim()) {
          setError(true);
          return false;
        }
        await cancel.mutateAsync({ id: receiptId, reason: reason.trim(), warehouseId: o.warehouseId });
        notify(t("purchasing.cancel.done"), "success");
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="cancel-receipt-dialog"
    >
      <Text textStyle="sm" color="ink.muted">
        {t("purchasing.cancel.warning")}
      </Text>
      {receipt && (
        <chakra.ul listStyleType="none" m="0" p="0" borderWidth="1px" borderColor="border" rounded="md" data-testid="cancel-receipt-lots">
          {receipt.items.map((it) => (
            <chakra.li key={it.id} px="3" py="2" borderBottomWidth="1px" borderColor="border" _last={{ borderBottomWidth: 0 }}>
              <Flex justify="space-between" gap="3">
                <Text textStyle="sm" truncate>
                  {names.get(it.purchaseOrderItemId) ?? "—"}
                </Text>
                <Text textStyle="sm" fontWeight="semibold" whiteSpace="nowrap">
                  −{num(it.unitFactor > 1n ? it.qty / Number(it.unitFactor) : it.qty, lang)} {it.unitName}
                </Text>
              </Flex>
              <Text textStyle="xs" color="ink.muted">
                {t(isNoExpiryDay(it.expiryDate) ? `${K}ret.lotNoExpiry` : `${K}ret.lot`, { batch: it.batchNumber || "—", expiry: dayText(it.expiryDate, lang), receipt: receipt.receiptNo })}
              </Text>
            </chakra.li>
          ))}
        </chakra.ul>
      )}
      <Field.Root required invalid={error}>
        <Field.Label>
          {t("purchasing.cancel.reason")}
          <Field.RequiredIndicator />
        </Field.Label>
        <Input
          value={reason}
          placeholder={t("purchasing.cancel.reasonPlaceholder")}
          onChange={(e) => {
            setReason(e.target.value);
            setError(false);
          }}
        />
        <Field.ErrorText>{t("serverErrors.purchasing.reasonRequired")}</Field.ErrorText>
      </Field.Root>
    </FormDialog>
  );
}
