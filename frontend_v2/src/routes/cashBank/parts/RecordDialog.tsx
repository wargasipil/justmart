import { Input, NativeSelect, SimpleGrid } from "@chakra-ui/react";
import { DatePicker, FormDialog, fromIsoDate, MoneyInput, notify, toDateValue } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { CapitalDirection } from "@gen/finance_iface/v1/finance_pb";

import { K, signed, useLang } from "../format";
import { CAPITAL, checkRecord, type Direction, hasErrors, type RecordForm, recordKindOf } from "../forms";
import type { MoneyAccount } from "../model";
import { useFinanceCategories, useRecordCapital, useRecordExpense, useRecordIncome } from "../queries";
import { showServerError, translate } from "../serverErrors";
import { momentOfDay, todayYmd } from "../time";
import { AccountSelect } from "./AccountSelect";
import { FormField } from "./FormField";
import { SegmentSwitch } from "./SegmentSwitch";

type Errors = Partial<Record<"account" | "amount" | "category" | "day", string>>;

export interface RecordDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  accounts: readonly MoneyAccount[];
  // account is the account the dialog starts on (the detail page's).
  account?: string;
}

// RecordDialog is "Catat transaksi" (kit guidelines, "Creating things"):
// Masuk / Keluar, the account and the amount, a category (required; its list
// follows Masuk or Keluar), the date and a description. Masuk books other
// income (RecordIncome, an income category) or "Modal masuk" (the owner's
// own money, RecordCapital IN); Keluar an expense (RecordExpense, an expense
// category) or "Prive" (RecordCapital OUT). The categories are Kategori
// transaksi (Kas & bank "..."). The kit example's receipt (Bukti) is left
// out: the server keeps no attachments. A past day is booked at local noon,
// today at now; a day in a closed period is refused on the date field
// (finance.period_closed).
export function RecordDialog({ open, onOpenChange, accounts, account }: RecordDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const income = useRecordIncome();
  const expense = useRecordExpense();
  const capital = useRecordCapital();
  const categoriesQ = useFinanceCategories(false, open);
  const today = todayYmd();
  const [form, setForm] = useState<RecordForm>(() => ({
    direction: "out",
    account: account ?? null,
    amount: null,
    category: "",
    day: today,
    note: "",
  }));
  const [errors, setErrors] = useState<Errors>({});
  const set = (patch: Partial<RecordForm>) => setForm((f) => ({ ...f, ...patch }));
  const list = useMemo(
    () => (categoriesQ.data ?? []).filter((c) => c.active && c.kind === (form.direction === "in" ? "income" : "expense")),
    [categoriesQ.data, form.direction],
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}form.recordTitle`)}
      description={t(`${K}form.recordDescription`)}
      saveLabel={t(`${K}form.save`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkRecord(
          form,
          list.map((c) => c.id),
        );
        setErrors(translate(found, t));
        if (hasErrors(found)) return false;
        const base = {
          accountId: form.account!,
          amount: BigInt(form.amount!),
          occurredOn: BigInt(momentOfDay(form.day!)),
          note: form.note.trim(),
        };
        switch (recordKindOf(form.direction, form.category)) {
          case "income":
            await income.mutateAsync({ ...base, categoryId: form.category });
            break;
          case "expense":
            await expense.mutateAsync({ ...base, categoryId: form.category });
            break;
          case "capitalIn":
            await capital.mutateAsync({ ...base, direction: CapitalDirection.IN });
            break;
          case "capitalOut":
            await capital.mutateAsync({ ...base, direction: CapitalDirection.OUT });
            break;
        }
        const name = accounts.find((a) => a.id === form.account)?.name ?? "";
        const amount = form.direction === "in" ? form.amount! : -form.amount!;
        notify(t(`${K}toast.recorded`, { amount: signed(amount, lang), name }), "success");
      }}
      onError={(err) =>
        showServerError(err, { amount: "amount", date: "day", categoryId: "category" }, (f, m) => setErrors({ [f]: m }), t)
      }
    >
      <SegmentSwitch<Direction>
        label={t(`${K}form.direction`)}
        value={form.direction}
        onChange={(direction) => set({ direction, category: "" })}
        options={[
          { value: "in", label: t(`${K}form.in`), tone: "green" },
          { value: "out", label: t(`${K}form.out`), tone: "red" },
        ]}
        size="md"
        full
      />
      <FormField label={t(`${K}form.account`)} required error={errors.account}>
        <AccountSelect accounts={accounts} value={form.account} onChange={(id) => set({ account: id })} />
      </FormField>
      <FormField label={t(`${K}form.amount`)} required error={errors.amount}>
        <MoneyInput
          size="lg"
          value={form.amount}
          onValueChange={({ value }) => set({ amount: value })}
          css={{ fontSize: "xl", fontWeight: "semibold" }}
        />
      </FormField>
      <SimpleGrid columns={{ base: 1, md: 2 }} gap="4">
        <FormField label={t(`${K}form.category`)} required error={errors.category}>
          <NativeSelect.Root>
            <NativeSelect.Field
              value={form.category}
              onChange={(e) => set({ category: e.target.value })}
              placeholder={t(`${K}form.pickCategory`)}
              aria-label={t(`${K}form.category`)}
            >
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
              <optgroup label={t(`${K}form.ownerMoney`)}>
                <option value={CAPITAL}>{t(form.direction === "in" ? `${K}cat.ownerCapital` : `${K}cat.ownerDrawing`)}</option>
              </optgroup>
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </FormField>
        <FormField label={t(`${K}form.day`)} required error={errors.day}>
          <DatePicker
            value={form.day ? toDateValue(form.day) : null}
            onValueChange={({ iso }) => set({ day: iso ? fromIsoDate(iso) : null })}
            max={toDateValue(today)}
            label={t(`${K}form.day`)}
          />
        </FormField>
      </SimpleGrid>
      <FormField label={t(`${K}form.description`)}>
        <Input value={form.note} onChange={(e) => set({ note: e.target.value })} placeholder={t(`${K}form.descriptionPlaceholder`)} />
      </FormField>
    </FormDialog>
  );
}
