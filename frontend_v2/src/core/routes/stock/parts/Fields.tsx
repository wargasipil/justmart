import { Field } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { kindKey, writeOffKinds } from "../model/dispose";
import { ChoiceSelect } from "../../../components/ChoiceSelect";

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
    <ChoiceSelect
      value={value}
      onChange={onChange}
      testId="write-off-kind"
      items={[
        ...(empty ? [{ value: "", label: t("inventory.stocktake.selectKind") }] : []),
        ...writeOffKinds.map((k) => ({ value: k, label: t(`inventory.stocktake.writeOffKinds.${kindKey(k)}`) })),
      ]}
    />
  );
}

export const kindLabel = (t: (k: string) => string, k: string) => (k ? t(`inventory.stocktake.writeOffKinds.${kindKey(k)}`) : "");
