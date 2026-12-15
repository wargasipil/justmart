import { Field, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { K } from "../format";

export interface FormFieldProps {
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  // error is the sentence shown under the field (already translated).
  error?: string;
  children: ReactNode;
}

// FormField is one field of the money dialogs (as in the kit example): its
// label (a star when required, "(optional)" when it may stay empty), the
// control, a hint and the answer of the checks under it.
export function FormField({ label, required, optional, hint, error, children }: FormFieldProps) {
  const { t } = useTranslation();
  return (
    <Field.Root required={required} invalid={error !== undefined}>
      <Field.Label>
        {label}
        {required && <Field.RequiredIndicator />}
        {optional && (
          <Text as="span" color="ink.muted" fontWeight="normal">
            {t(`${K}form.optional`)}
          </Text>
        )}
      </Field.Label>
      {children}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error ?? null}</Field.ErrorText>
    </Field.Root>
  );
}
