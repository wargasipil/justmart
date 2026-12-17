import { SegmentGroup, Switch } from "@chakra-ui/react";
import type { TFunction } from "i18next";

import type { FieldError } from "../model";

// The settings page's small controls, as in the kit's shop-settings example:
// Toggle is an on/off setting named by its row's label; Choice a few options
// side by side, the chosen one filled in the brand's colour.

export function Toggle({
  checked,
  onChange,
  labelledBy,
  disabled,
}: {
  checked: boolean;
  onChange(checked: boolean): void;
  labelledBy: string;
  disabled?: boolean;
}) {
  return (
    <Switch.Root
      colorPalette="brand"
      checked={checked}
      disabled={disabled}
      onCheckedChange={(d) => onChange(d.checked)}
      ids={{ label: labelledBy }}
    >
      <Switch.HiddenInput />
      <Switch.Control />
    </Switch.Root>
  );
}

export function Choice<V extends string>({
  value,
  items,
  onChange,
  labelledBy,
}: {
  value: V;
  items: readonly { value: V; label: string }[];
  onChange(value: V): void;
  labelledBy: string;
}) {
  return (
    <SegmentGroup.Root
      size="sm"
      value={value}
      aria-labelledby={labelledBy}
      onValueChange={(e) => {
        const next = items.find((i) => i.value === e.value);
        if (next) onChange(next.value);
      }}
      css={{
        "& [data-part=indicator]": { bg: "brand.solid", boxShadow: "none" },
        "& [data-part=item][data-state=checked]": { color: "brand.contrast", fontWeight: "semibold" },
      }}
    >
      <SegmentGroup.Indicator />
      <SegmentGroup.Items items={items.map((i) => ({ value: i.value, label: i.label }))} />
    </SegmentGroup.Root>
  );
}

export const K = "v2.settings.";

// errorText turns a model error (a text key under v2.settings) into its text.
export function errorText(t: TFunction, e: FieldError | undefined): string | undefined {
  return e ? t(`${K}${e.key}`, e.vars ?? {}) : undefined;
}
