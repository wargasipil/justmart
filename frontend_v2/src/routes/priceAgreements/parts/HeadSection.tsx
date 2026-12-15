import { Field, Grid, Text } from "@chakra-ui/react";
import { DatePicker, FormPage, fromIsoDate, toDateValue } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { type AgrErrors, type AgrForm, headErrors } from "../form";
import { K } from "../words";
import { SupplierSearch } from "./SupplierSearch";

export interface HeadSectionProps {
  form: AgrForm;
  errors: AgrErrors;
  // serverUntil is the server's sentence for the dates, when it refused them.
  serverUntil?: string;
  serverSupplier?: string;
  onChange(form: AgrForm): void;
}

const dateValue = (iso: string) => {
  const d = iso ? fromIsoDate(iso) : null;
  return d ? toDateValue(d) : null;
};

// HeadSection is the form's first card (kit HeadSection): the supplier, Berlaku
// dari and the optional "s/d" (empty: no end date). Every line gets these
// dates.
export function HeadSection({ form, errors, serverUntil, serverSupplier, onChange }: HeadSectionProps) {
  const { t } = useTranslation();
  const untilError = errors.until ? t(`${K}form.untilBefore`) : serverUntil;
  const supplierError = errors.supplier ? t(`${K}form.supplierMissing`) : serverSupplier;
  const n = headErrors(errors) + (serverUntil && !errors.until ? 1 : 0) + (serverSupplier && !errors.supplier ? 1 : 0);
  return (
    <FormPage.Section id="head" title={t(`${K}form.secHead`)} errors={n}>
      <Grid templateColumns={{ base: "1fr", md: "2fr 1fr 1fr" }} gap="4">
        <Field.Root required invalid={!!supplierError}>
          <Field.Label>
            {t("inventory.priceAgreements.supplier")}
            <Field.RequiredIndicator />
          </Field.Label>
          <SupplierSearch value={form.supplierId} onChange={(supplierId) => onChange({ ...form, supplierId })} invalid={!!supplierError} testId="agr-supplier" />
          <Field.ErrorText>{supplierError}</Field.ErrorText>
        </Field.Root>
        <Field.Root>
          <Field.Label>{t("inventory.priceAgreements.validFrom")}</Field.Label>
          <DatePicker value={dateValue(form.from)} onValueChange={({ iso }) => onChange({ ...form, from: iso ?? "" })} data-testid="agr-from" />
        </Field.Root>
        <Field.Root invalid={!!untilError}>
          <Field.Label>{t(`${K}form.until`)}</Field.Label>
          <DatePicker
            value={dateValue(form.until)}
            onValueChange={({ iso }) => onChange({ ...form, until: iso ?? "" })}
            min={dateValue(form.from)}
            invalid={!!untilError}
            data-testid="agr-until"
          />
          {untilError ? (
            <Field.ErrorText>{untilError}</Field.ErrorText>
          ) : (
            <Text textStyle="xs" color="ink.muted" mt="1">
              {t(`${K}form.untilHint`)}
            </Text>
          )}
        </Field.Root>
      </Grid>
    </FormPage.Section>
  );
}
