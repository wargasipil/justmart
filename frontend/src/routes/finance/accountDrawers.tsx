import { Button, HStack, Stack } from "@chakra-ui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

import EntityDrawer from "../../components/EntityDrawer";
import FormField from "../../components/FormField";
import { AccountType, type FinancialAccount } from "../../gen/finance_iface/v1/finance_pb";
import { isFutureYmd, ymdToUnix } from "../../lib/finance";
import { useServerFormErrors } from "../../lib/formErrors";
import { useResetOnOpen } from "../../lib/formReset";
import { toast } from "../../lib/toaster";
import { useCreateAccountMutation, useUpdateAccountMutation } from "../../queries/finance";
import AccountFormFields, { accountBaseFields, requireNumberUnlessCash } from "./AccountFormFields";

// Create / edit a Keuangan account (OWNER). The shared body (type, name, bank
// fields, description) is AccountFormFields; what differs lives here: the type
// is chosen once (a cash box does not become a bank account), and the opening
// balance is a create-only figure — afterwards the balance moves only through
// entries (transfer, capital, reconcile, or the sales/payments that post on
// their own).

const CreateSchema = z
  .object({
    ...accountBaseFields,
    type: z.coerce
      .number()
      .int()
      .refine((v) => v !== AccountType.UNSPECIFIED, { params: { i18n: "validation.required" } }),
    openingBalance: z.coerce.bigint().min(0n),
    // The day the opening balance was held. "" = today. `date` (not openingOn)
    // so the server's finance.date_in_future lands here like on every other
    // Keuangan form.
    date: z.string().refine((v) => !isFutureYmd(v), { params: { i18n: "validation.dateInFuture" } }),
  })
  .superRefine((v, ctx) => requireNumberUnlessCash(v.type, v.accountNumber, ctx));
type CreateValues = z.infer<typeof CreateSchema>;

const EMPTY_CREATE: CreateValues = {
  type: AccountType.CASH,
  name: "",
  provider: "",
  accountNumber: "",
  holderName: "",
  description: "",
  openingBalance: 0n,
  date: "",
};

const EditSchema = z
  .object({ ...accountBaseFields, type: z.coerce.number().int() })
  .superRefine((v, ctx) => requireNumberUnlessCash(v.type, v.accountNumber, ctx));
type EditValues = z.infer<typeof EditSchema>;

const EMPTY_EDIT: EditValues = {
  type: AccountType.CASH,
  name: "",
  provider: "",
  accountNumber: "",
  holderName: "",
  description: "",
};

export function CreateAccountDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const create = useCreateAccountMutation();
  const form = useForm<CreateValues>({ resolver: zodResolver(CreateSchema), defaultValues: EMPTY_CREATE });
  useResetOnOpen(form, open, EMPTY_CREATE);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    const isCash = v.type === AccountType.CASH;
    try {
      await create.mutateAsync({
        type: v.type,
        name: v.name,
        provider: isCash ? "" : v.provider.trim(),
        accountNumber: isCash ? "" : v.accountNumber.trim(),
        holderName: isCash ? "" : v.holderName.trim(),
        description: v.description.trim(),
        openingBalance: v.openingBalance,
        openingOn: ymdToUnix(v.date),
      });
      toast.success(t("finance.accounts.created"));
      onClose();
    } catch (err) {
      onServerError(err); // finance.name_taken → name, finance.account_number_required → number, …
    }
  });

  return (
    <EntityDrawer
      open={open}
      onClose={onClose}
      title={t("finance.accounts.add")}
      footer={
        <HStack justify="space-between">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button colorPalette="blue" onClick={submit} loading={create.isPending}>
            {t("common.save")}
          </Button>
        </HStack>
      }
    >
      <form onSubmit={submit}>
        <Stack gap={4}>
          <AccountFormFields form={form} />
          <FormField
            control={form.control}
            name="openingBalance"
            label={t("finance.fields.openingBalance")}
            helperText={t("finance.hints.openingBalance")}
            money
          />
          <FormField
            control={form.control}
            name="date"
            label={t("finance.fields.openingOn")}
            helperText={t("finance.hints.openingOn")}
            type="date"
          />
        </Stack>
      </form>
    </EntityDrawer>
  );
}

export function EditAccountDrawer({
  account,
  onClose,
}: {
  account: FinancialAccount | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const update = useUpdateAccountMutation();
  const values: EditValues = account
    ? {
        type: account.type,
        name: account.name,
        provider: account.provider,
        accountNumber: account.accountNumber,
        holderName: account.holderName,
        description: account.description,
      }
    : EMPTY_EDIT;
  const form = useForm<EditValues>({ resolver: zodResolver(EditSchema), defaultValues: values, values });
  useResetOnOpen(form, account != null, values);
  const onServerError = useServerFormErrors(form);

  const submit = form.handleSubmit(async (v) => {
    if (!account) return;
    const isCash = account.type === AccountType.CASH;
    try {
      await update.mutateAsync({
        id: account.id,
        name: v.name,
        provider: isCash ? "" : v.provider.trim(),
        accountNumber: isCash ? "" : v.accountNumber.trim(),
        holderName: isCash ? "" : v.holderName.trim(),
        description: v.description.trim(),
      });
      toast.success(t("finance.accounts.saved"));
      onClose();
    } catch (err) {
      onServerError(err);
    }
  });

  return (
    <EntityDrawer
      open={account != null}
      onClose={onClose}
      title={account ? `${t("finance.accounts.editTitle")} · ${account.name}` : ""}
      footer={
        <HStack justify="space-between">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button colorPalette="blue" onClick={submit} loading={update.isPending}>
            {t("common.save")}
          </Button>
        </HStack>
      }
    >
      <form onSubmit={submit}>
        <Stack gap={4}>
          {/* Always the read-only badge, even while closing (account → null). */}
          <AccountFormFields form={form} lockedType={account?.type ?? AccountType.UNSPECIFIED} />
        </Stack>
      </form>
    </EntityDrawer>
  );
}
