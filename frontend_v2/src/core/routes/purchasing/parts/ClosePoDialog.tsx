import { Box, Field, Flex, Text, Textarea } from "@chakra-ui/react";
import { FormDialog } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import { closePreview } from "../model/close";
import { useClosePo } from "../queries";
import { K, money, num, useLang } from "../words";

export interface ClosePoDialogProps {
  o: PurchaseOrder;
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
}

// ClosePoDialog is Tutup PO (card BF2, v2.1.1): a partly received order the
// supplier will not finish is closed with what came in. It lists what will
// not come, the bill before and after (closePreview mirrors the server) and
// what is left to pay; a reason is required (it goes into Riwayat).
export function ClosePoDialog({ o, open, onOpenChange }: ClosePoDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const close = useClosePo();
  const p = closePreview(o);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(false);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t(`${K}closeTitle`, { no: o.poNo })}
      saveLabel={t(`${K}act.close`)}
      cancelLabel={t(`${K}keep`)}
      onSubmit={async ({ form }) => {
        if (!reason.trim()) {
          setError(true);
          (form.elements.namedItem("reason") as HTMLElement | null)?.focus();
          return false;
        }
        await close.mutateAsync({ id: o.id, reason: reason.trim() });
        notify(t(`${K}closed`, { no: o.poNo }), "success");
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="close-po-dialog"
    >
      <Text textStyle="sm" color="ink.muted" data-testid="close-po">
        {t(`${K}closeText`)}
      </Text>
      {p.short.length > 0 && (
        <Box borderWidth="1px" borderColor="border" rounded="md" px="3" py="2" data-testid="close-po-lines">
          <Text textStyle="xs" color="ink.muted" mb="1">
            {t(`${K}closeNotComing`)}
          </Text>
          {p.short.map((l) => (
            <Flex key={l.id} justify="space-between" gap="3" textStyle="sm">
              <Text truncate>{l.productName}</Text>
              <Text flexShrink={0} fontWeight="semibold" fontVariantNumeric="tabular-nums">
                {num(l.qty / l.unitFactor, lang)} {l.unitName}
              </Text>
            </Flex>
          ))}
        </Box>
      )}
      <Box textStyle="sm" data-testid="close-po-bill">
        <Text>{t(`${K}closeBill`, { from: money(p.oldTotal, lang), to: money(p.total, lang) })}</Text>
        <Text fontWeight="semibold">
          {p.owed >= 0n ? t(`${K}closeOwed`, { amount: money(p.owed, lang) }) : t(`${K}closeOverpaid`, { amount: money(-p.owed, lang) })}
        </Text>
      </Box>
      <Field.Root required invalid={error}>
        <Field.Label>
          {t(`${K}closeReason`)}
          <Field.RequiredIndicator />
        </Field.Label>
        <Textarea
          name="reason"
          rows={2}
          value={reason}
          data-testid="close-reason"
          onChange={(e) => {
            setReason(e.target.value);
            setError(false);
          }}
        />
        <Field.ErrorText>{t(`${K}closeReasonRequired`)}</Field.ErrorText>
      </Field.Root>
    </FormDialog>
  );
}
