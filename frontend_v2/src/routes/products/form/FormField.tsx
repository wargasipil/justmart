import { Field, Text } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { FieldError } from "./checks";

export interface FormFieldProps {
  label: string;
  required?: boolean;
  optional?: boolean;
  hint?: ReactNode;
  error?: FieldError;
  // srOnly keeps the label for screen readers only (unit rows on desktop,
  // where the column headings name the fields).
  srOnly?: boolean;
  children: ReactNode;
}

// FormField (copied from the kit example) is one field of the product form:
// its label (a star when required, "(opsional)" when it may stay empty), the
// control, a hint, and the check's answer under it.
export function FormField({ label, required, optional, hint, error, srOnly, children }: FormFieldProps) {
  const { t } = useTranslation();
  return (
    <Field.Root required={required} invalid={error !== undefined}>
      <Field.Label srOnly={srOnly}>
        {label}
        {required && <Field.RequiredIndicator />}
        {optional && (
          <Text as="span" color="ink.muted" fontWeight="normal">
            {t("v2.products.form.optional")}
          </Text>
        )}
      </Field.Label>
      {children}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error ? ("text" in error ? error.text : t(error.key, { ...error.vars })) : null}</Field.ErrorText>
    </Field.Root>
  );
}
