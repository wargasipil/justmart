import { Input, SimpleGrid, Textarea } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { K } from "../format";
import { type AccountForm, checkAccount, hasErrors } from "../forms";
import { type AccountType, typeOf, wireType } from "../ledger";
import type { MoneyAccount } from "../model";
import { useSaveAccount } from "../queries";
import { showServerError, translate } from "../serverErrors";
import { todayYmd, unixAt } from "../time";
import { FormField } from "./FormField";
import { SegmentSwitch } from "./SegmentSwitch";

type Errors = Partial<Record<"type" | "name" | "number" | "opening" | "openingDay" | "note", string>>;

export interface AccountDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // editing is the account being edited; without it the dialog adds one.
  editing?: MoneyAccount;
  // onSaved runs after the server took it (the page toasts and opens it).
  onSaved(account: MoneyAccount, created: boolean): void;
}

const formOf = (a?: MoneyAccount): AccountForm => ({
  type: a ? typeOf(a.type) : "bank",
  name: a?.name ?? "",
  provider: a?.provider ?? "",
  number: a?.accountNumber ?? "",
  holder: a?.holder ?? "",
  opening: null,
  openingDay: todayYmd(),
  note: a?.note ?? "",
});

// openingOn is the start of the opening day; today is "now" (the server
// refuses a future moment, and the start of today may already hold sales).
const openingOn = (day: Ymd) => (unixAt(day) >= unixAt(todayYmd()) ? 0n : BigInt(unixAt(day)));

// AccountDialog adds or edits a money account (kit guidelines, "Creating
// things"; full screen on phones): the type (Kas / Bank / Dompet digital),
// the name, the bank or wallet company and number (not for cash), the
// holder, the opening balance with its date, and a note. Keuangan sets the
// type and the opening balance once, when the account is added
// (CreateAccount); editing changes only the name, the bank, the number, the
// holder and the note (UpdateAccount). The page gives it a new key each time
// it opens.
export function AccountDialog({ open, onOpenChange, editing, onSaved }: AccountDialogProps) {
  const { t } = useTranslation();
  const save = useSaveAccount();
  const [form, setForm] = useState<AccountForm>(() => formOf(editing));
  const [errors, setErrors] = useState<Errors>({});
  const set = (patch: Partial<AccountForm>) => setForm((f) => ({ ...f, ...patch }));
  const locked = !!editing;
  const cash = form.type === "cash";

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(editing ? `${K}form.editTitle` : `${K}form.addTitle`)}
      description={editing ? undefined : t(`${K}form.addDescription`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkAccount(form);
        setErrors(translate(found, t));
        if (hasErrors(found)) return false;
        const fields = {
          name: form.name.trim(),
          provider: cash ? "" : form.provider.trim(),
          accountNumber: cash ? "" : form.number.trim(),
          holderName: form.holder.trim(),
          description: form.note.trim(),
        };
        const saved = editing
          ? await save.mutateAsync({ id: editing.id, update: { id: editing.id, ...fields } })
          : await save.mutateAsync({
              create: {
                ...fields,
                type: wireType[form.type],
                openingBalance: BigInt(form.opening ?? 0),
                // The opening balance counts from the start of its day.
                openingOn: openingOn(form.openingDay!),
              },
            });
        onSaved(saved, !editing);
      }}
      onError={(err) =>
        showServerError(
          err,
          { name: "name", type: "type", accountNumber: "number", openingBalance: "opening", date: "openingDay", note: "note" },
          (f, m) => setErrors({ [f]: m }),
          t,
        )
      }
    >
      <FormField label={t(`${K}form.type`)} required error={errors.type} hint={locked ? t(`${K}form.typeLocked`) : undefined}>
        <SegmentSwitch<AccountType>
          label={t(`${K}form.type`)}
          value={form.type}
          onChange={(type) => set({ type })}
          options={(["cash", "bank", "wallet"] as const).map((v) => ({ value: v, label: t(`${K}typeShort.${v}`) }))}
          size="md"
          full
          disabled={locked}
        />
      </FormField>
      <FormField label={t(`${K}form.name`)} required error={errors.name}>
        <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={t(`${K}form.namePlaceholder`)} />
      </FormField>
      {!cash && (
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
          <FormField label={t(form.type === "bank" ? `${K}form.bank` : `${K}form.provider`)}>
            <Input
              value={form.provider}
              onChange={(e) => set({ provider: e.target.value })}
              placeholder={t(form.type === "bank" ? `${K}form.providerPlaceholderBank` : `${K}form.providerPlaceholderWallet`)}
            />
          </FormField>
          <FormField label={t(form.type === "bank" ? `${K}form.number` : `${K}form.walletNumber`)} required error={errors.number}>
            <Input value={form.number} onChange={(e) => set({ number: e.target.value })} fontFamily="mono" inputMode="numeric" />
          </FormField>
        </SimpleGrid>
      )}
      <FormField label={t(`${K}form.holder`)} optional>
        <Input value={form.holder} onChange={(e) => set({ holder: e.target.value })} />
      </FormField>
      {!editing && (
        <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "minmax(0, 1fr) 14rem" }} gap="4">
          <FormField label={t(`${K}form.opening`)} hint={t(`${K}form.openingHint`)} error={errors.opening}>
            <MoneyInput value={form.opening} onValueChange={({ value }) => set({ opening: value })} />
          </FormField>
          <FormField label={t(`${K}form.openingDay`)} required error={errors.openingDay}>
            <DatePicker
              value={form.openingDay ? toDateValue(form.openingDay) : null}
              onValueChange={({ iso }) => set({ openingDay: iso ? fromIsoDate(iso) : null })}
              max={toDateValue(todayYmd())}
              label={t(`${K}form.openingDay`)}
            />
          </FormField>
        </SimpleGrid>
      )}
      <FormField label={t(`${K}form.noteField`)} optional error={errors.note}>
        <Textarea value={form.note} onChange={(e) => set({ note: e.target.value })} rows={2} />
      </FormField>
    </FormDialog>
  );
}
