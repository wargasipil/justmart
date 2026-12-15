import { Box, Button, Field, HStack, Stack, Text } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import AccountSelect from "../../components/AccountSelect";
import EntityDialog from "../../components/EntityDialog";
import EnumSelect from "../../components/EnumSelect";
import FormField from "../../components/FormField";
import { PaymentSource } from "../../gen/pos_iface/v1/sale_pb";
import { useAuth } from "../../lib/auth";
import { formatDateOnly } from "../../lib/dateRange";
import { isFutureYmd, todayYmd, ymdToUnix } from "../../lib/finance";
import { formatMoney } from "../../lib/format";
import { useServerFormErrors } from "../../lib/formErrors";
import { useResetOnOpen } from "../../lib/formReset";
import { canSeeFinance } from "../../lib/roles";
import { toast } from "../../lib/toaster";
import { useReceiveSalePaymentMutation } from "../../queries/sales";

// "Terima pembayaran" on a credit sale. Same shape as the PO PayDialog: stays
// MOUNTED driven by `open`, RHF + Zod, the amount defaults to what is still
// owed and may not exceed it (sale.overpay on the server too), the date to
// today (never the future, never before the sale). The money goes into the
// warehouse's cash / non-cash takings account, or — for whoever can read
// Keuangan — a picked account.

const Schema = z.object({
  amount: z.coerce.bigint().min(1n),
  source: z.string(),
  accountId: z.string(),
  paidOn: z.string().min(1).refine((v) => !isFutureYmd(v), { params: { i18n: "validation.dateInFuture" } }),
  note: z.string(),
});
type FormValues = z.infer<typeof Schema>;

function schemaFor(outstanding: number, saleDay: string) {
  const max = BigInt(Math.max(0, Math.trunc(outstanding)));
  return Schema.refine((v) => v.amount <= max, { path: ["amount"], params: { i18n: "validation.overpay" } }).refine(
    (v) => !saleDay || v.paidOn >= saleDay,
    { path: ["paidOn"], params: { i18n: "serverErrors.credit.paidOnBeforeSale" } },
  );
}

const SOURCES = [
  { value: String(PaymentSource.CASH), key: "pos.paymentCash" },
  { value: String(PaymentSource.NON_CASH), key: "pos.paymentNonCash" },
];

export function ReceivePaymentDialog({
  open,
  onClose,
  saleId,
  outstanding,
  completedAt,
}: {
  open: boolean;
  onClose: () => void;
  saleId: string;
  outstanding: number;
  /** unix seconds; the earliest day a payment may be dated */
  completedAt: bigint;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const showAccount = canSeeFinance(user?.role);
  const mut = useReceiveSalePaymentMutation();
  const saleDay = completedAt > 0n ? formatDateOnly(new Date(Number(completedAt) * 1000)) : "";
  const defaults: FormValues = {
    amount: BigInt(Math.max(0, Math.trunc(outstanding))),
    source: String(PaymentSource.CASH),
    accountId: "",
    paidOn: todayYmd(),
    note: "",
  };
  const schema = useMemo(() => schemaFor(outstanding, saleDay), [outstanding, saleDay]);
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults });
  useResetOnOpen(form, open, defaults);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    try {
      await mut.mutateAsync({
        saleId,
        amount: v.amount,
        accountId: v.accountId,
        paymentSource: Number(v.source) as PaymentSource,
        paidOn: ymdToUnix(v.paidOn),
        note: v.note.trim(),
      });
      toast.success(t("credit.receivedToast"));
      onClose();
    } catch (err) {
      onServerError(err);
    }
  });

  return (
    <EntityDialog
      open={open}
      onClose={onClose}
      title={t("credit.receiveTitle")}
      footer={
        <HStack justify="space-between" w="full">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button colorPalette="blue" onClick={submit} loading={mut.isPending}>
            {t("credit.receive")}
          </Button>
        </HStack>
      }
    >
      <form onSubmit={submit}>
        <Stack gap={4}>
          <Box>
            <Text fontSize="xs" color="fg.muted">
              {t("credit.owed")}
            </Text>
            <Text fontSize="md" fontFamily="mono">
              {formatMoney(outstanding)}
            </Text>
          </Box>
          <FormField control={form.control} name="amount" label={t("credit.amount")} required money />
          <Controller
            control={form.control}
            name="source"
            render={({ field, fieldState }) => (
              <Field.Root invalid={!!fieldState.error}>
                <Field.Label>{t("credit.source")}</Field.Label>
                <EnumSelect
                  value={field.value}
                  onChange={field.onChange}
                  items={SOURCES}
                  itemToString={(s) => t(s.key)}
                  itemToValue={(s) => s.value}
                />
                {fieldState.error && <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>}
              </Field.Root>
            )}
          />
          {showAccount && (
            <Controller
              control={form.control}
              name="accountId"
              render={({ field, fieldState }) => (
                <Field.Root invalid={!!fieldState.error}>
                  <Field.Label>{t("credit.account")}</Field.Label>
                  <AccountSelect value={field.value} onChange={field.onChange} placeholder={t("credit.accountNone")} />
                  {fieldState.error ? (
                    <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>
                  ) : (
                    <Field.HelperText>{t("credit.accountHint")}</Field.HelperText>
                  )}
                </Field.Root>
              )}
            />
          )}
          <FormField control={form.control} name="paidOn" label={t("credit.paidOn")} required type="date" />
          <FormField control={form.control} name="note" label={t("credit.note")} />
        </Stack>
      </form>
    </EntityDialog>
  );
}
