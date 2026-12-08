import { Box, Button, Field, HStack, SimpleGrid, Text } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import AccountSelect from "../../components/AccountSelect";
import EntityDialog from "../../components/EntityDialog";
import FormField from "../../components/FormField";
import { CapitalDirection, type FinancialAccount } from "../../gen/finance_iface/v1/finance_pb";
import { formatSignedMoney, isFutureYmd, movementColor, todayYmd, ymdToUnix } from "../../lib/finance";
import { formatMoney } from "../../lib/format";
import { useServerFormErrors } from "../../lib/formErrors";
import { useResetOnOpen } from "../../lib/formReset";
import { toast } from "../../lib/toaster";
import {
  useReconcileAccountMutation,
  useRecordCapitalMutation,
  useTransferFundsMutation,
} from "../../queries/finance";
import { BalanceText, InfoField } from "./financeBits";

// The three ways the OWNER moves an account's money by hand, as modals on the
// account page. Each stays MOUNTED and is driven by `open` (never
// `{open && <Dialog…>}` — that strands Ark's body lock), resets on open, and
// routes the server's field tokens onto its fields (finance.amount_invalid →
// amount, finance.date_in_future → date, finance.same_account → toAccountId,
// finance.note_required → note); anything else falls back to a toast.

const dateRule = z.string().refine((v) => !isFutureYmd(v), { params: { i18n: "validation.dateInFuture" } });

function DialogFooter({ onClose, onSubmit, busy, label }: { onClose: () => void; onSubmit: () => void; busy: boolean; label: string }) {
  const { t } = useTranslation();
  return (
    <HStack justify="space-between">
      <Button variant="ghost" onClick={onClose}>
        {t("common.cancel")}
      </Button>
      <Button colorPalette="blue" onClick={onSubmit} loading={busy}>
        {label}
      </Button>
    </HStack>
  );
}

// ---------- Transfer ----------

const TransferSchema = z.object({
  toAccountId: z.string().min(1),
  amount: z.coerce.bigint().min(1n),
  date: dateRule,
  note: z.string(),
});
type TransferValues = z.infer<typeof TransferSchema>;

/** Move money from this account to another active one: two linked entries. */
export function TransferDialog({
  account,
  open,
  onClose,
}: {
  account: FinancialAccount;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const transfer = useTransferFundsMutation();
  const empty: TransferValues = { toAccountId: "", amount: 0n, date: todayYmd(), note: "" };
  const form = useForm<TransferValues>({ resolver: zodResolver(TransferSchema), defaultValues: empty });
  useResetOnOpen(form, open, empty);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    try {
      await transfer.mutateAsync({
        fromAccountId: account.id,
        toAccountId: v.toAccountId,
        amount: v.amount,
        occurredOn: ymdToUnix(v.date),
        note: v.note.trim(),
      });
      toast.success(t("finance.transfer.done"));
      onClose();
    } catch (err) {
      onServerError(err);
    }
  });

  return (
    <EntityDialog
      open={open}
      onClose={onClose}
      title={t("finance.transfer.title")}
      footer={<DialogFooter onClose={onClose} onSubmit={submit} busy={transfer.isPending} label={t("finance.actions.transfer")} />}
    >
      <form onSubmit={submit}>
        <Box display="flex" flexDirection="column" gap={4}>
          <InfoField label={t("finance.transfer.from")}>
            <Text fontWeight="medium">{account.name}</Text>
            <Text fontSize="xs" color="fg.muted">
              {t("finance.transfer.balance")}: <BalanceText amount={account.balance} />
            </Text>
          </InfoField>
          <Controller
            control={form.control}
            name="toAccountId"
            render={({ field, fieldState }) => (
              <Field.Root required invalid={!!fieldState.error}>
                <Field.Label>
                  {t("finance.transfer.to")}
                  <Field.RequiredIndicator />
                </Field.Label>
                <AccountSelect value={field.value} onChange={field.onChange} excludeId={account.id} />
                {fieldState.error && <Field.ErrorText>{fieldState.error.message}</Field.ErrorText>}
              </Field.Root>
            )}
          />
          <FormField control={form.control} name="amount" label={t("finance.fields.amount")} required money />
          <FormField control={form.control} name="date" label={t("finance.fields.date")} type="date" />
          <FormField control={form.control} name="note" label={t("finance.fields.note")} />
        </Box>
      </form>
    </EntityDialog>
  );
}

// ---------- Capital in / out ----------

const CapitalSchema = z.object({
  amount: z.coerce.bigint().min(1n),
  date: dateRule,
  note: z.string(),
});
type CapitalValues = z.infer<typeof CapitalSchema>;

/**
 * The owner's own money: IN puts it into this account, OUT takes it out (prive).
 * `direction` null = closed; the page's two buttons each open it one way.
 */
export function CapitalDialog({
  account,
  direction,
  onClose,
}: {
  account: FinancialAccount;
  direction: CapitalDirection | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const record = useRecordCapitalMutation();
  const open = direction != null;
  const isIn = direction === CapitalDirection.IN;
  const empty: CapitalValues = { amount: 0n, date: todayYmd(), note: "" };
  const form = useForm<CapitalValues>({ resolver: zodResolver(CapitalSchema), defaultValues: empty });
  useResetOnOpen(form, open, empty);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    if (direction == null) return;
    try {
      await record.mutateAsync({
        accountId: account.id,
        direction,
        amount: v.amount,
        occurredOn: ymdToUnix(v.date),
        note: v.note.trim(),
      });
      toast.success(isIn ? t("finance.capital.doneIn") : t("finance.capital.doneOut"));
      onClose();
    } catch (err) {
      onServerError(err);
    }
  });

  const title = isIn ? t("finance.actions.capitalIn") : t("finance.actions.capitalOut");
  return (
    <EntityDialog
      open={open}
      onClose={onClose}
      title={`${title} · ${account.name}`}
      footer={<DialogFooter onClose={onClose} onSubmit={submit} busy={record.isPending} label={title} />}
    >
      <form onSubmit={submit}>
        <Box display="flex" flexDirection="column" gap={4}>
          <Text fontSize="sm" color="fg.muted">
            {isIn ? t("finance.capital.hintIn") : t("finance.capital.hintOut")}
          </Text>
          <FormField control={form.control} name="amount" label={t("finance.fields.amount")} required money />
          <FormField control={form.control} name="date" label={t("finance.fields.date")} type="date" />
          <FormField control={form.control} name="note" label={t("finance.fields.note")} />
        </Box>
      </form>
    </EntityDialog>
  );
}

// ---------- Reconcile ----------

// `book` rides in the form (never rendered) so the "note required when it
// differs" rule can compare against it inside one static schema.
const ReconcileSchema = z
  .object({
    book: z.bigint(),
    actual: z.coerce.bigint().min(0n),
    note: z.string(),
  })
  .superRefine((v, ctx) => {
    if (v.actual !== v.book && !v.note.trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["note"], params: { i18n: "validation.noteRequired" } });
    }
  });
type ReconcileValues = z.infer<typeof ReconcileSchema>;

/**
 * The owner counts what is really in the account and types it; the difference
 * (shown live) posts as an ADJUSTMENT, and the account is stamped reconciled
 * either way. Prefilled with the book balance, so a matching count is one click.
 */
export function ReconcileDialog({
  account,
  open,
  onClose,
}: {
  account: FinancialAccount;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const reconcile = useReconcileAccountMutation();
  const book = account.balance;
  const empty: ReconcileValues = { book, actual: book > 0n ? book : 0n, note: "" };
  const form = useForm<ReconcileValues>({ resolver: zodResolver(ReconcileSchema), defaultValues: empty });
  useResetOnOpen(form, open, empty);
  const onServerError = useServerFormErrors(form);
  const actualRaw = useWatch({ control: form.control, name: "actual" });
  const actual = toBigInt(actualRaw);
  const diff = actual - book;

  const submit = form.handleSubmit(async (v) => {
    try {
      const res = await reconcile.mutateAsync({ accountId: account.id, actualBalance: v.actual, note: v.note.trim() });
      toast.success(
        res.difference === 0n
          ? t("finance.reconcile.doneMatched")
          : t("finance.reconcile.doneAdjusted", { amount: formatSignedMoney(res.difference) }),
      );
      onClose();
    } catch (err) {
      onServerError(err);
    }
  });

  return (
    <EntityDialog
      open={open}
      onClose={onClose}
      title={`${t("finance.reconcile.title")} · ${account.name}`}
      footer={
        <DialogFooter onClose={onClose} onSubmit={submit} busy={reconcile.isPending} label={t("finance.actions.reconcile")} />
      }
    >
      <form onSubmit={submit}>
        <Box display="flex" flexDirection="column" gap={4}>
          <Text fontSize="sm" color="fg.muted">
            {t("finance.reconcile.hint")}
          </Text>
          <FormField control={form.control} name="actual" label={t("finance.reconcile.actual")} required money />
          <SimpleGrid columns={2} gap={3}>
            <InfoField label={t("finance.reconcile.book")}>
              <BalanceText amount={book} />
            </InfoField>
            <InfoField label={t("finance.reconcile.difference")}>
              <Text as="span" fontFamily="mono" fontWeight="semibold" color={movementColor(diff)}>
                {diff === 0n ? formatMoney(0n) : formatSignedMoney(diff)}
              </Text>
            </InfoField>
          </SimpleGrid>
          <Text fontSize="xs" color={diff === 0n ? "fg.success" : "fg.muted"}>
            {diff === 0n ? t("finance.reconcile.matched") : t("finance.reconcile.willAdjust")}
          </Text>
          <FormField
            control={form.control}
            name="note"
            label={t("finance.fields.note")}
            required={diff !== 0n}
            helperText={t("finance.reconcile.noteHint")}
          />
        </Box>
      </form>
    </EntityDialog>
  );
}

/** A MoneyInput value (digit string, or the bigint default) as a bigint. */
function toBigInt(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  const digits = String(v ?? "").replace(/\D/g, "");
  return digits ? BigInt(digits) : 0n;
}
