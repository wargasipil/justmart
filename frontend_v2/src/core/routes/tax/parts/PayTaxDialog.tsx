import { Input } from "@chakra-ui/react";
import { DatePicker, formatMonth, fromIsoDate, FormDialog, isoDate, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { TaxPeriod } from "@gen/finance_iface/v1/statement_pb";

import { money, useLang } from "../../cashBank/format";
import { AccountSelect } from "../../cashBank/parts/AccountSelect";
import { FormField } from "../../cashBank/parts/FormField";
import { useMoneyAccounts } from "../../cashBank/queries";
import { showServerError } from "../../cashBank/serverErrors";
import { momentOfDay, todayYmd } from "../../cashBank/time";
import { checkPay, type FieldError, hasErrors, type PayForm } from "../model";
import { usePayTax } from "../queries";

const K = "v2.tax.";

type Field = "account" | "amount" | "day";

export interface PayTaxDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  period: TaxPeriod;
}

// monthName is "Desember 2026" of "2026-12".
export function monthName(period: string, lang: "id" | "en"): string {
  const [y, m] = period.split("-").map(Number);
  return y && m ? formatMonth(y, m, lang) : period;
}

// PayTaxDialog (the owner) records a PPh Final payment (setoran) for one tax
// month: the account it is paid from, the amount (what is still owed, by
// default), the day (today, or an earlier day booked at local noon), the
// NTPN from the payment slip and a note. The checks answer next to their
// field; the server's answers (finance.tax_overpaid,
// finance.account_required, finance.period_closed...) land on the same
// fields. The page gives it a new key each time it opens.
export function PayTaxDialog({ open, onOpenChange, period }: PayTaxDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const pay = usePayTax();
  const accounts = useMoneyAccounts(false, open);
  const today = todayYmd();
  const outstanding = Number(period.outstanding);
  const [form, setForm] = useState<PayForm>({ account: null, amount: outstanding, day: isoDate(today) });
  const [ntpn, setNtpn] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const set = (patch: Partial<PayForm>) => setForm((f) => ({ ...f, ...patch }));
  const name = monthName(period.period, lang);
  const errorText = (e: FieldError | undefined) => (e ? t(`${K}err.${e.key}`, e.vars ?? {}) : undefined);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}payForm.title`, { period: name })}
      description={t(`${K}payForm.description`)}
      saveLabel={t(`${K}payForm.save`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkPay(form, outstanding);
        setErrors({ account: errorText(found.account), amount: errorText(found.amount), day: errorText(found.day) });
        if (hasErrors(found)) return false;
        await pay.mutateAsync({
          period: period.period,
          accountId: form.account!,
          amount: BigInt(form.amount!),
          paidOn: BigInt(momentOfDay(fromIsoDate(form.day!)!)),
          ntpn: ntpn.trim(),
          note: note.trim(),
        });
        notify(t(`${K}payForm.done`, { period: name, amount: money(form.amount!, lang) }), "success");
      }}
      onError={(err) =>
        showServerError<Field>(err, { accountId: "account", amount: "amount", date: "day", period: "day" }, (f, m) => setErrors({ [f]: m }), t)
      }
    >
      <FormField label={t(`${K}payForm.account`)} required error={errors.account}>
        <AccountSelect accounts={accounts.data ?? []} value={form.account} onChange={(id) => set({ account: id })} />
      </FormField>
      <FormField
        label={t(`${K}payForm.amount`)}
        required
        error={errors.amount}
        hint={t(`${K}payForm.owed`, { amount: money(outstanding, lang) })}
      >
        <MoneyInput size="lg" value={form.amount} onValueChange={({ value }) => set({ amount: value })} css={{ fontSize: "xl", fontWeight: "semibold" }} />
      </FormField>
      <FormField label={t(`${K}payForm.day`)} required error={errors.day}>
        <DatePicker
          value={form.day ? toDateValue(fromIsoDate(form.day)!) : null}
          onValueChange={({ iso }) => set({ day: iso })}
          max={toDateValue(today)}
          label={t(`${K}payForm.day`)}
        />
      </FormField>
      <FormField label={t(`${K}payForm.ntpn`)} optional hint={t(`${K}payForm.ntpnHint`)}>
        <Input value={ntpn} onChange={(e) => setNtpn(e.target.value)} maxLength={40} inputMode="numeric" />
      </FormField>
      <FormField label={t(`${K}payForm.note`)} optional>
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </FormField>
    </FormDialog>
  );
}
