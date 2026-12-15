import { Field, Textarea } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

import { K } from "../format";

export interface ReasonFieldProps {
  value: string;
  onChange(value: string): void;
  error?: string;
}

// ReasonField is the reason for a difference under a check (reconcile or
// cash count). Keuangan writes the difference into the statement as a
// Selisih pencocokan row and requires a reason for it; the row's note is
// this text.
export function ReasonField({ value, onChange, error }: ReasonFieldProps) {
  const { t } = useTranslation();
  return (
    <Field.Root required invalid={!!error} mt="4">
      <Field.Label>
        {t(`${K}rec.reason`)}
        <Field.RequiredIndicator />
      </Field.Label>
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} rows={2} placeholder={t(`${K}rec.reasonPlaceholder`)} />
      {!error && <Field.HelperText>{t(`${K}rec.reasonHint`)}</Field.HelperText>}
      <Field.ErrorText>{error ?? null}</Field.ErrorText>
    </Field.Root>
  );
}
