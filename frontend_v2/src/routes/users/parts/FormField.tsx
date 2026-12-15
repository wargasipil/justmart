import { Field } from "@chakra-ui/react";
import type { ReactNode } from "react";

// FormField is one field of a dialog: its label (a star when required), the
// control, a hint, and the check's answer under it. Copied from the kit
// example's parts/FormField.tsx, taking an already translated error.
export function FormField({
  label,
  required,
  hint,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <Field.Root required={required} invalid={!!error}>
      <Field.Label>
        {label}
        {required && <Field.RequiredIndicator />}
      </Field.Label>
      {children}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error}</Field.ErrorText>
    </Field.Root>
  );
}
