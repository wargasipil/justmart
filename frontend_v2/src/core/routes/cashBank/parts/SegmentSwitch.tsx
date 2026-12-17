import { Button, ButtonGroup } from "@chakra-ui/react";

export interface SegmentOption<V extends string> {
  value: V;
  label: string;
  // tone colours the chosen option: "red" for money out, else the brand.
  tone?: "brand" | "red" | "green";
}

export interface SegmentSwitchProps<V extends string> {
  options: readonly SegmentOption<V>[];
  value: V;
  onChange(value: V): void;
  // label names the group for screen readers.
  label: string;
  size?: "sm" | "md";
  // full stretches the options over the whole width (the dialog's In / Out).
  full?: boolean;
  disabled?: boolean;
}

// SegmentSwitch is a row of joined buttons where one is chosen: the
// statement's All / In / Out, the dialog's In / Out and the account type. The
// chosen one is filled in its soft colour and pressed for screen readers.
export function SegmentSwitch<V extends string>({ options, value, onChange, label, size = "sm", full = false, disabled = false }: SegmentSwitchProps<V>) {
  return (
    <ButtonGroup size={size} variant="outline" attached role="group" aria-label={label} w={full ? "full" : undefined}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Button
            key={o.value}
            flex={full ? "1" : undefined}
            aria-pressed={on}
            colorPalette={on ? (o.tone ?? "brand") : "gray"}
            variant={on ? "subtle" : "outline"}
            fontWeight={on ? "semibold" : "normal"}
            disabled={disabled && !on}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </Button>
        );
      })}
    </ButtonGroup>
  );
}
