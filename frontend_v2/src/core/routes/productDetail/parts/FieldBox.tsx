import { Field } from "@chakra-ui/react";
import type { ReactNode } from "react";
import { ChoiceSelect } from "../../../components/ChoiceSelect";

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
  ariaLabel?: string;
  testId?: string;
  /** Menu wider than a narrow trigger (a unit picker in a table row). */
  sameWidth?: boolean;
}

// Select is a short fixed choice (units, discount modes): the shared
// ChoiceSelect (Chakra Select), named by the FieldBox around it.
export function Select({ value, onChange, options, ariaLabel, testId, sameWidth }: SelectProps) {
  return (
    <ChoiceSelect value={value} onChange={onChange} items={options} ariaLabel={ariaLabel} testId={testId} sameWidth={sameWidth} />
  );
}
