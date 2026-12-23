import { Box, Field, Grid, Input, Text } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, isoDate, SanSkeleton, toDateValue, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { errorCode } from "../../../lib/errors";
import { isNoExpiryDay } from "../../../lib/expiry";
import { serverFieldError } from "../../../lib/formErrors";
import { checkReturn, hasReturnErrors, type ReturnErrors, type ReturnForm, returnRequestOf, returnValue, startReturn } from "../model/returns";
import { useReceipts, useReturnGoods } from "../queries";
import { dayText, K, money, num, useLang } from "../words";

export interface ReturnDialogProps {
  o: PurchaseOrder;
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
}

// ReturnDialog is "Retur barang" (CreatePurchaseReturn): goods that came in
// on this order going back to the supplier. Every received lot still in stock
// is listed with what is left of it, in the unit it came in; a reason is
// required. The value goes off what is owed on the order (a negative rest is
// the supplier's credit); the stock leaves the order's warehouse.
export function ReturnDialog({ o, open, onOpenChange }: ReturnDialogProps) {
  const { t } = useTranslation();
  const q = useReceipts(o.id);
  if (q.isPending) {
    return (
      <FormDialog open={open} onOpenChange={onOpenChange} size="lg" title={t("purchasing.return.title")} onSubmit={() => false}>
        <SanSkeleton shape="line" lines={4} />
      </FormDialog>
    );
  }
  return <ReturnForm_ o={o} open={open} onOpenChange={onOpenChange} start={startReturn(q.data ?? [], isoDate(todayOf()))} />;
}

function ReturnForm_({ o, open, onOpenChange, start }: ReturnDialogProps & { start: ReturnForm }) {
  const { t } = useTranslation();
  const lang = useLang();
  const save = useReturnGoods();
  const today = isoDate(todayOf());
  const [form, setForm] = useState<ReturnForm>(start);
  const [errors, setErrors] = useState<ReturnErrors>({ lines: {} });
  const names = new Map(o.items.map((it) => [it.productId, it.productName]));
  const value = returnValue(form);
  const empty = form.lines.length === 0;

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      size="lg"
      title={t("purchasing.return.title")}
      description={empty ? undefined : t(`${K}ret.help`, { no: o.poNo, warehouse: o.warehouseName || "—" })}
      saveLabel={t(`${K}ret.save`)}
      cancelLabel={t("common.cancel")}
      summary={empty ? undefined : { label: t("purchasing.return.refundAmount"), value: money(value, lang) }}
      onSubmit={async () => {
        if (empty) return false;
        const e = checkReturn(form, today);
        setErrors(e);
        if (hasReturnErrors(e)) return false;
        await save.mutateAsync({ req: returnRequestOf(o.id, form), warehouseId: o.warehouseId });
        notify(t(`${K}ret.done`, { amount: money(value, lang), no: o.poNo }), "success");
      }}
      onError={(err) => notify.failed({ title: t("v2.saveFailed"), description: serverFieldError(err).message, code: errorCode(err), error: err })}
      data-testid="return-dialog"
    >
      {empty ? (
        <Text color="ink.muted">{t("purchasing.return.nothingReturnable")}</Text>
      ) : (
        <>
          <Grid templateColumns={{ base: "1fr", md: "2fr 1fr" }} gap="3">
            <Field.Root required invalid={errors.reason}>
              <Field.Label>
                {t("purchasing.return.reason")}
                <Field.RequiredIndicator />
              </Field.Label>
              <Input
                value={form.reason}
                placeholder={t("purchasing.return.reasonPlaceholder")}
                onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
                data-testid="ret-reason"
              />
              <Field.ErrorText>{t("serverErrors.purchasing.reasonRequired")}</Field.ErrorText>
            </Field.Root>
            <Field.Root invalid={errors.returnedAt}>
              <Field.Label>{t("purchasing.return.returnedAt")}</Field.Label>
              <DatePicker
                value={toDateValue(fromIsoDate(form.returnedAt) ?? todayOf())}
                max={toDateValue(todayOf())}
                onValueChange={({ iso }) => iso && setForm((f) => ({ ...f, returnedAt: iso }))}
                label={t("purchasing.return.returnedAt")}
              />
              <Field.ErrorText>{t(`${K}recv.dayFuture`)}</Field.ErrorText>
            </Field.Root>
          </Grid>
          <Box>
            {form.lines.map((l) => (
              <Grid
                key={l.receiptItemId}
                templateColumns={{ base: "1fr 7rem", md: "minmax(0, 1fr) 8rem" }}
                gap="3"
                py="3"
                alignItems="center"
                borderBottomWidth="1px"
                borderColor="border"
                data-testid={`ret-${l.receiptItemId}`}
              >
                <Box minW="0">
                  <Text truncate>{names.get(l.productId) ?? "—"}</Text>
                  <Text textStyle="xs" color="ink.muted">
                    {t(isNoExpiryDay(l.expiry) ? `${K}ret.lotNoExpiry` : `${K}ret.lot`, { batch: l.batchNumber || "—", expiry: dayText(l.expiry, lang), receipt: l.receiptNo })}
                  </Text>
                  <Text textStyle="xs" color="ink.muted">
                    {t(`${K}ret.max`, { n: `${num(l.max, lang)} ${l.unitName}` })}
                  </Text>
                </Box>
                <Field.Root invalid={!!errors.lines[l.receiptItemId]}>
                  <Input
                    inputMode="numeric"
                    value={l.qty}
                    aria-label={t(`${K}lineLabel`, { what: t("purchasing.qty"), name: names.get(l.productId) ?? "" })}
                    onChange={(e) => {
                      const qty = e.target.value.replace(/\D/g, "");
                      setForm((f) => ({ ...f, lines: f.lines.map((x) => (x.receiptItemId === l.receiptItemId ? { ...x, qty } : x)) }));
                    }}
                  />
                  <Field.ErrorText>{t(`${K}recv.qtyMax`, { n: num(l.max, lang) })}</Field.ErrorText>
                </Field.Root>
              </Grid>
            ))}
            {errors.none && (
              <Text textStyle="sm" color="red.fg" mt="2">
                {t(`${K}ret.none`)}
              </Text>
            )}
          </Box>
          <Field.Root>
            <Field.Label>{t("purchasing.note")}</Field.Label>
            <Input value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
          </Field.Root>
        </>
      )}
    </FormDialog>
  );
}
