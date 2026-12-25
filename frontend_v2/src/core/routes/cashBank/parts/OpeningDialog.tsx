import { SimpleGrid, Textarea } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { notify } from "../../../lib/notify";
import { K, money, useLang } from "../format";
import type { MoneyAccount } from "../model";
import { useSetOpeningBalance } from "../queries";
import { showServerError } from "../serverErrors";
import { todayYmd, unixAt, ymdOfUnix } from "../time";
import { FormField } from "./FormField";

type Errors = Partial<Record<"opening" | "openingDay" | "note", string>>;

export interface OpeningDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  account: MoneyAccount;
  // The opening in force (AccountData.openingBalance / openingAt).
  current: { balance: bigint; at: bigint };
}

// OpeningDialog is "Saldo awal" on an account that already exists (v2.0.3,
// SetOpeningBalance): the amount and its day, prefilled with the opening in
// force, and an optional note. The server undoes the old opening (a
// "Pembatalan Saldo awal" row on its day) and posts the new one, so every
// balance after it follows. The same day keeps the opening's moment (ahead of
// that day's sales). A day inside the closed books or after the account's
// first other movement is refused on the date field. Owner only (the page
// shows the action to canWrite).
export function OpeningDialog({ open, onOpenChange, account, current }: OpeningDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const save = useSetOpeningBalance();
  const [amount, setAmount] = useState<number | null>(() => Number(current.balance));
  const [day, setDay] = useState<Ymd | null>(() => ymdOfUnix(current.at) ?? todayYmd());
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Errors>({});

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}openingSet.title`, { name: account.name })}
      description={t(`${K}openingSet.description`)}
      saveLabel={t(`${K}openingSet.save`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!day) {
          setErrors({ openingDay: t(`${K}err.whenRequired`) });
          return false;
        }
        if (amount !== null && amount < 0) {
          setErrors({ opening: t(`${K}err.openingInvalid`) });
          return false;
        }
        setErrors({});
        const res = await save.mutateAsync({
          accountId: account.id,
          openingBalance: BigInt(amount ?? 0),
          openingOn: BigInt(unixAt(day)),
          note: note.trim(),
        });
        notify(
          res.entries.length
            ? t(`${K}openingSet.done`, { name: account.name, amount: money(BigInt(amount ?? 0), lang) })
            : t(`${K}openingSet.same`),
          "success",
        );
      }}
      onError={(err) =>
        showServerError(err, { openingBalance: "opening", date: "openingDay", note: "note" }, (f, m) => setErrors({ [f]: m }), t)
      }
    >
      <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "minmax(0, 1fr) 14rem" }} gap="4">
        <FormField label={t(`${K}form.opening`)} hint={t(`${K}form.openingHint`)} error={errors.opening}>
          <MoneyInput value={amount} onValueChange={({ value }) => setAmount(value)} />
        </FormField>
        <FormField label={t(`${K}form.openingDay`)} required error={errors.openingDay}>
          <DatePicker
            value={day ? toDateValue(day) : null}
            onValueChange={({ iso }) => setDay(iso ? fromIsoDate(iso) : null)}
            max={toDateValue(todayYmd())}
            label={t(`${K}form.openingDay`)}
          />
        </FormField>
      </SimpleGrid>
      <FormField label={t(`${K}form.noteField`)} optional hint={t(`${K}openingSet.noteHint`)} error={errors.note}>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
      </FormField>
    </FormDialog>
  );
}
