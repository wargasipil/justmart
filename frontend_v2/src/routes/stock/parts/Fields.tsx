import { Field, NativeSelect } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { kindKey, writeOffKinds } from "../model/dispose";

// FormField: label (star when required), control, hint, the check's answer.
export function FormField({ label, required, hint, error, children }: { label: string; required?: boolean; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <Field.Root required={required} invalid={error !== undefined}>
      <Field.Label>
        {label}
        {required && <Field.RequiredIndicator />}
      </Field.Label>
      {children}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error ?? null}</Field.ErrorText>
    </Field.Root>
  );
}

// KindSelect picks a write-off reason (the old frontend's labels,
// inventory.stocktake.writeOffKinds.*). `empty` adds a "pick one" first.
export function KindSelect({ value, onChange, empty }: { value: string; onChange(v: string): void; empty?: boolean }) {
  const { t } = useTranslation();
  return (
    <NativeSelect.Root>
      <NativeSelect.Field value={value} onChange={(e) => onChange(e.target.value)} data-testid="write-off-kind">
        {empty && <option value="">{t("inventory.stocktake.selectKind")}</option>}
        {writeOffKinds.map((k) => (
          <option key={k} value={k}>
            {t(`inventory.stocktake.writeOffKinds.${kindKey(k)}`)}
          </option>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}

export const kindLabel = (t: (k: string) => string, k: string) => (k ? t(`inventory.stocktake.writeOffKinds.${kindKey(k)}`) : "");
