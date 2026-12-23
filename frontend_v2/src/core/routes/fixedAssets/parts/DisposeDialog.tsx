import { chakra, Flex, Input, SimpleGrid } from "@chakra-ui/react";
import { confirm, DatePicker, formatShortDate, fromIsoDate, FormDialog, isoDate, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { FixedAsset } from "@gen/finance_iface/v1/finance_pb";

import { money, useLang } from "../../cashBank/format";
import { AccountSelect } from "../../cashBank/parts/AccountSelect";
import { FormField } from "../../cashBank/parts/FormField";
import { useMoneyAccounts } from "../../cashBank/queries";
import { showServerError } from "../../cashBank/serverErrors";
import { todayYmd } from "../../cashBank/time";
import { checkDispose, disposalResult, type DisposeForm, type FieldError, hasErrors } from "../form";
import { useDisposeFixedAsset } from "../queries";

const K = "v2.fixedAssets.dispose.";

type Field = "day" | "amount" | "account";

export interface DisposeDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  asset: FixedAsset;
}

// DisposeDialog (the owner) is "Lepas aset": the day it was sold or scrapped,
// the money received (0 = scrapped) and the account it went into (required
// when money came in), with the gain or loss against today's book value. It
// asks once more before the server books it (depreciation stops; the money
// in posts a FIXED_ASSET entry).
export function DisposeDialog({ open, onOpenChange, asset }: DisposeDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const dispose = useDisposeFixedAsset();
  const accounts = useMoneyAccounts(false, open);
  const today = todayYmd();
  const [form, setForm] = useState<DisposeForm>({ day: isoDate(today), amount: 0, account: null, note: "" });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const set = (patch: Partial<DisposeForm>) => setForm((f) => ({ ...f, ...patch }));
  const errorText = (e: FieldError | undefined) => (e ? t(`v2.fixedAssets.err.${e.key}`, e.vars ?? {}) : undefined);
  const book = Number(asset.bookValue);
  const result = disposalResult(form.amount, book);
  const day = fromIsoDate(form.day ?? "");
  const bought = fromIsoDate(asset.purchaseDate);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}title`, { name: asset.name })}
      description={t(`${K}description`)}
      saveLabel={t(`${K}save`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkDispose(form, asset.purchaseDate);
        setErrors({ day: errorText(found.day), amount: errorText(found.amount), account: errorText(found.account) });
        if (hasErrors(found)) return false;
        const sure = await confirm({
          title: t(`${K}confirmTitle`, { name: asset.name }),
          description: t(`${K}confirmText`, { amount: money(form.amount ?? 0, lang), date: day ? formatShortDate(day, lang) : form.day }),
          confirmLabel: t(`${K}save`),
          cancelLabel: t("common.cancel"),
          destructive: true,
        });
        if (!sure) return false;
        const amount = form.amount ?? 0;
        await dispose.mutateAsync({
          id: asset.id,
          disposedDate: form.day!,
          disposalAmount: BigInt(amount),
          accountId: amount > 0 ? form.account! : "",
          note: form.note.trim(),
        });
        notify(t(`${K}done`, { name: asset.name }), "success");
      }}
      onError={(err) =>
        showServerError<Field>(err, { date: "day", accountId: "account", amount: "amount" }, (f, m) => setErrors({ [f]: m }), t)
      }
    >
      <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="4">
        <FormField label={t(`${K}day`)} required error={errors.day}>
          <DatePicker
            value={day ? toDateValue(day) : null}
            onValueChange={({ iso }) => set({ day: iso })}
            min={bought ? toDateValue(bought) : undefined}
            max={toDateValue(today)}
            label={t(`${K}day`)}
          />
        </FormField>
        <FormField label={t(`${K}amount`)} required error={errors.amount} hint={t(`${K}amountHint`)}>
          <MoneyInput value={form.amount} onValueChange={({ value }) => set({ amount: value })} aria-label={t(`${K}amount`)} />
        </FormField>
      </SimpleGrid>
      <Flex
        justify="space-between"
        gap="3"
        wrap="wrap"
        px="3"
        py="2"
        rounded="md"
        bg="bg.muted"
        textStyle="sm"
        fontVariantNumeric="tabular-nums"
      >
        <chakra.span color="ink.muted">{t(`${K}book`, { amount: money(book, lang) })}</chakra.span>
        <chakra.strong color={result < 0 ? "red.fg" : "ink"}>
          {t(result < 0 ? `${K}loss` : `${K}gain`, { amount: money(Math.abs(result), lang) })}
        </chakra.strong>
      </Flex>
      {(form.amount ?? 0) > 0 && (
        <FormField label={t(`${K}account`)} required error={errors.account}>
          <AccountSelect accounts={accounts.data ?? []} value={form.account} onChange={(id) => set({ account: id })} />
        </FormField>
      )}
      <FormField label={t(`${K}note`)} optional>
        <Input value={form.note} onChange={(e) => set({ note: e.target.value })} />
      </FormField>
    </FormDialog>
  );
}
