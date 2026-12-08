import { Box, Button, Field, HStack, Stack, Text } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import AccountSelect from "../../components/AccountSelect";
import EntityDialog from "../../components/EntityDialog";
import FormField from "../../components/FormField";
import { useAuth } from "../../lib/auth";
import { isFutureYmd, todayYmd, ymdToUnix } from "../../lib/finance";
import { formatMoney } from "../../lib/format";
import { useServerFormErrors } from "../../lib/formErrors";
import { useResetOnOpen } from "../../lib/formReset";
import { canSeeFinance } from "../../lib/roles";
import { toast } from "../../lib/toaster";
import { usePayPurchaseMutation } from "../../queries/purchasing";

// Record a payment against a purchase order. Page-local, in the shared
// <EntityDialog>, and stays MOUNTED driven by its `open` prop — never
// `{open && <Dialog…>}` or an early `return null`, which would strand Ark's
// body lock and freeze the page.
//
// RHF + Zod like every other form: the amount defaults to what is still
// outstanding and may not exceed it (owner decision 2026-12-08; the server
// refuses it too with purchasing.overpay, and a refusal reloads the order, so
// the shown outstanding and the cap follow the order's real figure), the date to today (never the future — purchasing.paid_on_future
// on the server), and the paying ACCOUNT is optional: picking one posts the
// payment out of that Keuangan account; leaving it empty records the payment
// as "paid outside the accounts" (it still counts toward the order, nothing is
// booked). The picker is offered to whoever can read Keuangan (OWNER + Admin).

const Schema = z.object({
  amount: z.coerce.bigint().min(1n),
  accountId: z.string(),
  paidOn: z.string().min(1).refine((v) => !isFutureYmd(v), { params: { i18n: "validation.dateInFuture" } }),
  note: z.string(),
});
type FormValues = z.infer<typeof Schema>;

// The cap depends on the order, so the schema is built per outstanding.
function schemaFor(outstanding: number) {
  const max = BigInt(Math.max(0, Math.trunc(outstanding)));
  return Schema.refine((v) => v.amount <= max, { path: ["amount"], params: { i18n: "validation.overpay" } });
}

export function PayDialog({
  open,
  onClose,
  poId,
  outstanding,
}: {
  open: boolean;
  onClose: () => void;
  poId: string;
  outstanding: number;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const showAccount = canSeeFinance(user?.role);
  const payMut = usePayPurchaseMutation();
  const defaults: FormValues = {
    amount: BigInt(Math.max(0, Math.trunc(outstanding))),
    accountId: "",
    paidOn: todayYmd(),
    note: "",
  };
  const schema = useMemo(() => schemaFor(outstanding), [outstanding]);
  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults });
  useResetOnOpen(form, open, defaults);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    try {
      await payMut.mutateAsync({
        purchaseOrderId: poId,
        amount: v.amount,
        note: v.note.trim(),
        accountId: v.accountId,
        paidOn: ymdToUnix(v.paidOn),
      });
      toast.success(t("purchasing.actions.pay") + " ✓");
      onClose();
    } catch (err) {
      onServerError(err); // purchasing.paid_on_future → paidOn; the rest → toast
    }
  });

  return (
    <EntityDialog
      open={open}
      onClose={onClose}
      title={t("purchasing.payTitle")}
      footer={
        <HStack justify="space-between" w="full">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button colorPalette="blue" onClick={submit} loading={payMut.isPending}>
            {t("purchasing.actions.pay")}
          </Button>
        </HStack>
      }
    >
      <form onSubmit={submit}>
        <Stack gap={4}>
          <Box>
            <Text fontSize="xs" color="fg.muted">
              {t("purchasing.outstanding")}
            </Text>
            <Text fontSize="md" fontFamily="mono">
              {formatMoney(outstanding)}
            </Text>
          </Box>
          <FormField control={form.control} name="amount" label={t("purchasing.amount")} required money />
          {showAccount && (
            <Controller
              control={form.control}
              name="accountId"
              render={({ field, fieldState }) => (
                <Field.Root invalid={!!fieldState.error}>
                  <Field.Label>{t("purchasing.pay.account")}</Field.Label>
                  <AccountSelect value={field.value} onChange={field.onChange} placeholder={t("purchasing.pay.outside")} />
                  {fieldState.error ? (
                    <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>
                  ) : (
                    <Field.HelperText>{t("purchasing.pay.accountHint")}</Field.HelperText>
                  )}
                </Field.Root>
              )}
            />
          )}
          <FormField control={form.control} name="paidOn" label={t("purchasing.pay.paidOn")} required type="date" />
          <FormField control={form.control} name="note" label={t("purchasing.note")} />
        </Stack>
      </form>
    </EntityDialog>
  );
}
