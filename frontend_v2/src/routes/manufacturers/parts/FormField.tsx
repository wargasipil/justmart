import { Field, Input, Text, Textarea } from "@chakra-ui/react";
import { useTranslation } from "react-i18next";

export interface FormFieldProps {
  name: string;
  label: string;
  defaultValue?: string;
  placeholder?: string;
  hint?: string;
  // error is the translated answer of the checks (client or server).
  error?: string;
  required?: boolean;
  optional?: boolean;
  multiline?: boolean;
  type?: "text" | "email" | "tel";
}

// FormField is one field of the manufacturer form (copied from the kit
// example): its label (a star when required, "(opsional)" when it may stay
// empty), the input, a hint and the answer of the checks under it.
export function FormField({ name, label, defaultValue, placeholder, hint, error, required, optional, multiline, type }: FormFieldProps) {
  const { t } = useTranslation();
  return (
    <Field.Root required={required} invalid={error !== undefined}>
      <Field.Label>
        {label}
        {required && <Field.RequiredIndicator />}
        {optional && (
          <Text as="span" color="ink.muted" fontWeight="normal">
            {t("v2.manufacturers.form.optional")}
          </Text>
        )}
      </Field.Label>
      {multiline ? (
        <Textarea name={name} defaultValue={defaultValue} placeholder={placeholder} rows={3} autoresize />
      ) : (
        <Input name={name} type={type} defaultValue={defaultValue} placeholder={placeholder} />
      )}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error ?? null}</Field.ErrorText>
    </Field.Root>
  );
}
