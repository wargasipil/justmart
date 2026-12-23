import { chakra, Flex, Input, InputGroup, SimpleGrid, Stack, Text, Textarea } from "@chakra-ui/react";
import { DatePicker, formatShortDate, fromIsoDate, FormDialog, isoDate, MoneyInput, toDateValue } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { FixedAsset } from "@gen/finance_iface/v1/finance_pb";

import { money, useLang } from "../../cashBank/format";
import { AccountSelect } from "../../cashBank/parts/AccountSelect";
import { FormField } from "../../cashBank/parts/FormField";
import { SegmentSwitch } from "../../cashBank/parts/SegmentSwitch";
import { useMoneyAccounts } from "../../cashBank/queries";
import { showServerError } from "../../cashBank/serverErrors";
import { todayYmd } from "../../cashBank/time";
import { type AssetField, type AssetForm, checkAsset, type FieldError, hasErrors, monthlyPreview, PAID_BY_OWNER } from "../form";
import { useCreateFixedAsset, useUpdateFixedAsset } from "../queries";

const K = "v2.fixedAssets.";

export interface AssetDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  // asset: the asset to edit; none = a new one.
  asset?: FixedAsset;
}

type PaidFrom = "account" | "owner";

// AssetDialog (the owner) is "Tambah aset" and "Ubah": name, group, purchase
// day, cost, useful life (months), residual value, where the money came from
// (a money account, or "Dibayar pemilik": capital, no money out) and a note,
// with a live "Penyusutan per bulan" preview. Editing changes only the terms
// (name, group, life, residual, note): the cost, day and account are money
// already booked, shown read-only. The checks answer next to their field;
// the server's answers land on the same fields.
export function AssetDialog({ open, onOpenChange, asset }: AssetDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const edit = asset !== undefined;
  const create = useCreateFixedAsset();
  const update = useUpdateFixedAsset();
  const accounts = useMoneyAccounts(false, open && !edit);
  const today = todayYmd();
  const [paidFrom, setPaidFrom] = useState<PaidFrom>(asset && !asset.accountId ? "owner" : "account");
  const [form, setForm] = useState<AssetForm>(() => ({
    name: asset?.name ?? "",
    category: asset?.category ?? "",
    day: asset?.purchaseDate ?? isoDate(today),
    cost: asset ? Number(asset.cost) : null,
    life: asset ? asset.usefulLifeMonths : null,
    residual: asset ? Number(asset.residualValue) : null,
    account: asset ? asset.accountId : null,
    note: asset?.note ?? "",
  }));
  const [errors, setErrors] = useState<Partial<Record<AssetField, string>>>({});
  const set = (patch: Partial<AssetForm>) => setForm((f) => ({ ...f, ...patch }));
  const errorText = (e: FieldError | undefined) => (e ? t(`${K}err.${e.key}`, e.vars ?? {}) : undefined);
  const preview = monthlyPreview(form.cost, form.residual, form.life);
  const account = paidFrom === "owner" ? PAID_BY_OWNER : form.account;
  const name = form.name.trim();
  const bought = fromIsoDate(form.day ?? "");

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(edit ? `${K}form.editTitle` : `${K}form.addTitle`)}
      description={t(edit ? `${K}form.editDescription` : `${K}form.addDescription`)}
      saveLabel={t(`${K}form.save`)}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const found = checkAsset({ ...form, account }, edit);
        const out: Partial<Record<AssetField, string>> = {};
        for (const [f, e] of Object.entries(found) as [AssetField, FieldError | undefined][]) out[f] = errorText(e);
        setErrors(out);
        if (hasErrors(found)) return false;
        if (edit) {
          await update.mutateAsync({
            id: asset.id,
            name,
            category: form.category.trim(),
            usefulLifeMonths: form.life!,
            residualValue: BigInt(form.residual ?? 0),
            note: form.note.trim(),
          });
          notify(t(`${K}form.saved`, { name }), "success");
        } else {
          await create.mutateAsync({
            name,
            category: form.category.trim(),
            purchaseDate: form.day!,
            cost: BigInt(form.cost!),
            usefulLifeMonths: form.life!,
            residualValue: BigInt(form.residual ?? 0),
            accountId: account ?? PAID_BY_OWNER,
            note: form.note.trim(),
          });
          notify(t(`${K}form.added`, { name }), "success");
        }
      }}
      onError={(err) =>
        showServerError<AssetField>(
          err,
          { name: "name", date: "day", usefulLifeMonths: "life", residualValue: "residual", accountId: "account", amount: "cost", cost: "cost" },
          (f, m) => setErrors({ [f]: m }),
          t,
        )
      }
    >
      <FormField label={t(`${K}form.name`)} required error={errors.name}>
        <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={t(`${K}form.namePlaceholder`)} maxLength={100} />
      </FormField>
      <FormField label={t(`${K}form.category`)} optional>
        <Input value={form.category} onChange={(e) => set({ category: e.target.value })} placeholder={t(`${K}form.categoryPlaceholder`)} maxLength={60} />
      </FormField>

      {edit ? (
        <Text textStyle="sm" color="ink.muted">
          {t(`${K}form.fixed`, { cost: money(asset.cost, lang), date: bought ? formatShortDate(bought, lang) : asset.purchaseDate })}
        </Text>
      ) : (
        <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="4">
          <FormField label={t(`${K}form.day`)} required error={errors.day}>
            <DatePicker
              value={bought ? toDateValue(bought) : null}
              onValueChange={({ iso }) => set({ day: iso })}
              max={toDateValue(today)}
              label={t(`${K}form.day`)}
            />
          </FormField>
          <FormField label={t(`${K}form.cost`)} required error={errors.cost}>
            <MoneyInput value={form.cost} onValueChange={({ value }) => set({ cost: value })} aria-label={t(`${K}form.cost`)} />
          </FormField>
        </SimpleGrid>
      )}

      <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="4">
        <FormField label={t(`${K}form.life`)} required error={errors.life} hint={t(`${K}form.lifeHint`)}>
          <InputGroup endElement={t(`${K}form.lifeUnit`)}>
            <Input
              value={form.life ?? ""}
              inputMode="numeric"
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 4);
                set({ life: digits ? Number(digits) : null });
              }}
            />
          </InputGroup>
        </FormField>
        <FormField label={t(`${K}form.residual`)} optional error={errors.residual} hint={t(`${K}form.residualHint`)}>
          <MoneyInput value={form.residual} onValueChange={({ value }) => set({ residual: value })} aria-label={t(`${K}form.residual`)} />
        </FormField>
      </SimpleGrid>

      <Flex
        justify="space-between"
        align="center"
        gap="3"
        px="3"
        py="2"
        rounded="md"
        bg="bg.muted"
        textStyle="sm"
        fontVariantNumeric="tabular-nums"
        data-testid="asset-preview"
      >
        <chakra.span color="ink.muted">{t(`${K}form.preview`)}</chakra.span>
        {preview === null ? (
          <chakra.span color="ink.muted" textStyle="xs">
            {t(`${K}form.previewEmpty`)}
          </chakra.span>
        ) : (
          <chakra.strong color="ink">{money(preview, lang)}</chakra.strong>
        )}
      </Flex>

      {!edit && (
        <FormField label={t(`${K}form.paidFrom`)} required error={errors.account}>
          <Stack gap="2">
            <SegmentSwitch<PaidFrom>
              options={[
                { value: "account", label: t(`${K}form.fromAccount`) },
                { value: "owner", label: t(`${K}form.byOwner`) },
              ]}
              value={paidFrom}
              onChange={setPaidFrom}
              label={t(`${K}form.paidFrom`)}
              full
            />
            {paidFrom === "account" ? (
              <AccountSelect accounts={accounts.data ?? []} value={form.account || null} onChange={(id) => set({ account: id })} />
            ) : (
              <Text textStyle="xs" color="ink.muted">
                {t(`${K}form.byOwnerHint`)}
              </Text>
            )}
          </Stack>
        </FormField>
      )}
      <FormField label={t(`${K}form.note`)} optional>
        <Textarea value={form.note} onChange={(e) => set({ note: e.target.value })} rows={2} />
      </FormField>
    </FormDialog>
  );
}
