import { chakra, Flex, IconButton, Input, SimpleGrid } from "@chakra-ui/react";
import { DateTimePicker, FormDialog, MoneyInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { ArrowDownUpIcon, ArrowLeftRightIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { K, money, useLang } from "../format";
import { balancesAfter, checkTransfer, hasErrors, type TransferForm } from "../forms";
import type { MoneyAccount } from "../model";
import { useTransfer } from "../queries";
import { showServerError, translate } from "../serverErrors";
import { unixOfDate } from "../time";
import { AccountSelect } from "./AccountSelect";
import { FormField } from "./FormField";

type Errors = Partial<Record<"from" | "to" | "amount" | "fee" | "when", string>>;

export interface TransferDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // accounts are the active accounts (with their balances).
  accounts: readonly MoneyAccount[];
  // from is the account the dialog starts from (the row's or the page's).
  from?: string;
}

// TransferDialog is "Pindahkan uang" (kit guidelines, "Creating things"): a
// small form in a dialog, full screen on phones. From, a swap button, To
// (each with its balance), the amount, both balances after the move (the
// fee comes off the source too), an optional transfer fee (TransferFunds
// books it as a third row, Biaya transfer, out of the source), the date and
// a note. The checks answer next to their field; the server's answers
// (finance.same_account, finance.fee_invalid, finance.period_closed...) land
// on the same fields. The page gives it a new key each time it opens, so it
// starts empty.
export function TransferDialog({ open, onOpenChange, accounts, from }: TransferDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const transfer = useTransfer();
  const [form, setForm] = useState<TransferForm>(() => ({ from: from ?? null, to: null, amount: null, fee: null, when: new Date(), note: "" }));
  const [errors, setErrors] = useState<Errors>({});
  const set = (patch: Partial<TransferForm>) => setForm((f) => ({ ...f, ...patch }));
  const balance = (id: string) => Number(accounts.find((a) => a.id === id)?.balance ?? 0n);
  const fmt = (n: number) => money(n, lang);
  const after = balancesAfter(form, balance);
  const nameOf = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "";

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}form.moveTitle`)}
      description={t(`${K}form.moveDescription`)}
      saveLabel={t(`${K}form.moveSave`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkTransfer(form);
        setErrors(translate(found, t));
        if (hasErrors(found)) return false;
        await transfer.mutateAsync({
          fromAccountId: form.from!,
          toAccountId: form.to!,
          amount: BigInt(form.amount!),
          fee: BigInt(form.fee ?? 0),
          occurredOn: BigInt(Math.min(unixOfDate(form.when!), unixOfDate(new Date()))),
          note: form.note.trim(),
        });
        notify(t(`${K}toast.moved`, { amount: fmt(form.amount!), from: nameOf(form.from), to: nameOf(form.to) }), "success");
      }}
      onError={(err) =>
        showServerError(err, { fromAccountId: "from", toAccountId: "to", amount: "amount", fee: "fee", date: "when" }, (f, m) => setErrors({ [f]: m }), t)
      }
    >
      <FormField label={t(`${K}form.from`)} required error={errors.from}>
        <AccountSelect accounts={accounts} value={form.from} onChange={(id) => set({ from: id })} />
      </FormField>
      <IconButton
        alignSelf="flex-start"
        size="sm"
        variant="outline"
        color="brand.fg"
        aria-label={t(`${K}form.swap`)}
        onClick={() => set({ from: form.to, to: form.from })}
        my="-1"
      >
        <ArrowDownUpIcon />
      </IconButton>
      <FormField label={t(`${K}form.to`)} required error={errors.to}>
        <AccountSelect accounts={accounts} value={form.to} onChange={(id) => set({ to: id })} />
      </FormField>
      <FormField label={t(`${K}form.amount`)} required error={errors.amount}>
        <MoneyInput
          size="lg"
          value={form.amount}
          onValueChange={({ value }) => set({ amount: value })}
          css={{ fontSize: "xl", fontWeight: "semibold" }}
        />
      </FormField>
      {(after.from !== null || after.to !== null) && (
        <Flex
          gap="2"
          px="3"
          py="2"
          rounded="md"
          bg="bg.muted"
          textStyle="xs"
          color="ink.muted"
          justify="space-between"
          wrap="wrap"
          fontVariantNumeric="tabular-nums"
        >
          {after.from !== null && (
            <chakra.span>
              {t(`${K}form.after`, { name: nameOf(form.from) })}{" "}
              <chakra.strong color={after.from < 0 ? "red.fg" : "ink"}>{fmt(after.from)}</chakra.strong>
            </chakra.span>
          )}
          {after.to !== null && (
            <chakra.span>
              <ArrowLeftRightIcon size={12} aria-hidden style={{ display: "inline", marginRight: 6 }} />
              {t(`${K}form.after`, { name: nameOf(form.to) })} <chakra.strong color="ink">{fmt(after.to)}</chakra.strong>
            </chakra.span>
          )}
        </Flex>
      )}
      <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "2fr 3fr" }} gap="4">
        <FormField label={t(`${K}form.fee`)} optional error={errors.fee}>
          <MoneyInput value={form.fee} onValueChange={({ value }) => set({ fee: value })} aria-label={t(`${K}form.fee`)} />
        </FormField>
        <FormField label={t(`${K}form.when`)} required error={errors.when}>
          <DateTimePicker value={form.when} onValueChange={({ value }) => set({ when: value })} label={t(`${K}form.when`)} />
        </FormField>
      </SimpleGrid>
      <FormField label={t(`${K}form.note`)}>
        <Input value={form.note} onChange={(e) => set({ note: e.target.value })} placeholder={t(`${K}form.notePlaceholder`)} />
      </FormField>
    </FormDialog>
  );
}
