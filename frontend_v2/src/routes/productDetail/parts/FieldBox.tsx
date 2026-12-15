import { Field, NativeSelect } from "@chakra-ui/react";
import type { ReactNode } from "react";

interface FieldBoxProps {
  label: ReactNode;
  error?: string;
  hint?: ReactNode;
  required?: boolean;
  children: ReactNode;
}

// FieldBox is one labelled input of a FormDialog with its answer under it
// (kit FormDialog docs: Field.Root invalid + Field.ErrorText).
export function FieldBox({ label, error, hint, required, children }: FieldBoxProps) {
  return (
    <Field.Root required={required} invalid={!!error}>
      <Field.Label>
        {label} {required && <Field.RequiredIndicator />}
      </Field.Label>
      {children}
      {hint && !error && <Field.HelperText>{hint}</Field.HelperText>}
      <Field.ErrorText>{error}</Field.ErrorText>
    </Field.Root>
  );
}

interface SelectProps {
  value: string;
  onChange(value: string): void;
  options: readonly { value: string; label: string }[];
}

// Select is a short fixed choice (units, discount modes): a native select.
export function Select({ value, onChange, options }: SelectProps) {
  return (
    <NativeSelect.Root>
      <NativeSelect.Field value={value} onChange={(e) => onChange(e.currentTarget.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </NativeSelect.Field>
      <NativeSelect.Indicator />
    </NativeSelect.Root>
  );
}
