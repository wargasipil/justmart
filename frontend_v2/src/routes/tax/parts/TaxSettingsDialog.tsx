import { Flex, Heading, Input, NativeSelect, Separator, SimpleGrid, Switch, Textarea } from "@chakra-ui/react";
import { dateNames, FormDialog, MoneyInput, notify } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { StatementSettings } from "@gen/finance_iface/v1/statement_pb";

import { useLang } from "../../cashBank/format";
import { FormField } from "../../cashBank/parts/FormField";
import { showServerError } from "../../cashBank/serverErrors";
import { useSaveStatementSettings } from "../../reports/queries";
import { parseRate, rateInput } from "../model";

const K = "v2.tax.settingsForm.";

type Field = "rate" | "free" | "start";

export interface TaxSettingsDialogProps {
  open: boolean;
  onOpenChange(details: { open: boolean }): void;
  settings: StatementSettings;
}

const pad = (n: number) => String(n).padStart(2, "0");

// TaxSettingsDialog (the owner) is "Pengaturan pajak": PPh Final UMKM on or
// off, its rate (0,5% under PP 55/2022), the first taxed month, the yearly
// tax-free turnover (Rp 500.000.000 for an individual taxpayer, 0 for a
// company), and the statements' letterhead and signer (NPWP, address, name,
// title). It saves the whole statement settings (the CaLK's general note
// kept as it is); the server's answers (statement.tax_rate_invalid,
// statement.month_invalid, statement.free_turnover_invalid) land on their
// fields.
export function TaxSettingsDialog({ open, onOpenChange, settings }: TaxSettingsDialogProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const save = useSaveStatementSettings();
  const thisYear = new Date().getFullYear();
  const [enabled, setEnabled] = useState(settings.pphFinalEnabled);
  const [rate, setRate] = useState(rateInput(settings.pphFinalRateBp || 50, lang));
  const [startYear, startMonth] = settings.pphFinalStartMonth ? settings.pphFinalStartMonth.split("-") : ["", ""];
  const [year, setYear] = useState(startYear);
  const [month, setMonth] = useState(startMonth);
  const [free, setFree] = useState<number | null>(Number(settings.pphFinalFreeTurnover));
  const [npwp, setNpwp] = useState(settings.npwp);
  const [address, setAddress] = useState(settings.address);
  const [signerName, setSignerName] = useState(settings.signerName);
  const [signerTitle, setSignerTitle] = useState(settings.signerTitle);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const years = Array.from({ length: 7 }, (_, i) => thisYear + 1 - i);

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${K}title`)}
      description={t(`${K}description`)}
      saveLabel={t("common.save")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        const bp = parseRate(rate);
        const found: Partial<Record<Field, string>> = {};
        if (enabled && bp === null) found.rate = t("v2.tax.err.rateInvalid");
        if (free !== null && free < 0) found.free = t("v2.tax.err.freeInvalid");
        setErrors(found);
        if (Object.keys(found).length) return false;
        await save.mutateAsync({
          ...settings,
          pphFinalEnabled: enabled,
          pphFinalRateBp: bp ?? settings.pphFinalRateBp,
          // A year and a month, or none (the server then starts this month).
          pphFinalStartMonth: year && month ? `${year}-${month}` : "",
          pphFinalFreeTurnover: BigInt(free ?? 0),
          npwp: npwp.trim(),
          address: address.trim(),
          signerName: signerName.trim(),
          signerTitle: signerTitle.trim(),
        });
        notify(t(`${K}done`), "success");
      }}
      onError={(err) =>
        showServerError<Field>(
          err,
          { pphFinalRateBp: "rate", pphFinalFreeTurnover: "free", period: "start" },
          (f, m) => setErrors({ [f]: m }),
          t,
        )
      }
    >
      <Switch.Root colorPalette="brand" checked={enabled} onCheckedChange={(e) => setEnabled(e.checked)}>
        <Switch.HiddenInput />
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <Switch.Label>{t(`${K}enabled`)}</Switch.Label>
      </Switch.Root>
      <FormField label={t(`${K}rate`)} required={enabled} error={errors.rate} hint={t(`${K}rateHint`)}>
        <Flex align="center" gap="2" maxW="40">
          <Input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" disabled={!enabled} textAlign="end" />
          %
        </Flex>
      </FormField>
      <FormField label={t(`${K}start`)} error={errors.start}>
        <SimpleGrid columns={2} gap="3">
          <NativeSelect.Root disabled={!enabled}>
            <NativeSelect.Field
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                if (e.target.value && !year) setYear(String(thisYear));
              }}
              aria-label={t(`${K}month`)}
            >
              <option value="">{t(`${K}startNow`)}</option>
              {dateNames[lang].monthsLong.map((name, i) => (
                <option key={name} value={pad(i + 1)}>
                  {name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
          <NativeSelect.Root disabled={!enabled || !month}>
            <NativeSelect.Field value={year} onChange={(e) => setYear(e.target.value)} aria-label={t("v2.tax.year")}>
              <option value="">—</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </SimpleGrid>
      </FormField>
      <FormField label={t(`${K}freeTurnover`)} error={errors.free} hint={t(`${K}freeHint`)}>
        <MoneyInput value={free} onValueChange={({ value }) => setFree(value)} disabled={!enabled} aria-label={t(`${K}freeTurnover`)} />
      </FormField>

      <Separator />
      <Heading as="h3" textStyle="sm" fontWeight="semibold">
        {t(`${K}statement`)}
      </Heading>
      <FormField label={t(`${K}npwp`)} optional>
        <Input value={npwp} onChange={(e) => setNpwp(e.target.value)} maxLength={40} />
      </FormField>
      <FormField label={t(`${K}address`)} optional>
        <Textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={2} maxLength={400} />
      </FormField>
      <SimpleGrid gridTemplateColumns={{ base: "1fr", md: "1fr 1fr" }} gap="4">
        <FormField label={t(`${K}signerName`)} optional>
          <Input value={signerName} onChange={(e) => setSignerName(e.target.value)} maxLength={100} />
        </FormField>
        <FormField label={t(`${K}signerTitle`)} optional>
          <Input value={signerTitle} onChange={(e) => setSignerTitle(e.target.value)} placeholder={t(`${K}signerTitlePlaceholder`)} maxLength={100} />
        </FormField>
      </SimpleGrid>
    </FormDialog>
  );
}
