import { Button, ButtonGroup } from '@chakra-ui/react';
import type { ReactNode } from 'react';

export interface SegmentedItem<V extends string> {
  value: V;
  label: string;
  icon?: ReactNode;
}

export interface SegmentedProps<V extends string> {
  // label names the group for screen readers ("Group by").
  label: string;
  value: V;
  items: readonly SegmentedItem<V>[];
  onChange(value: V): void;
  'data-testid'?: string;
}

// Segmented is a row of joined buttons of which one is on (Day / Week /
// Month, Chart / Table): the one on is tinted brand.
export function Segmented<V extends string>({ label, value, items, onChange, ...rest }: SegmentedProps<V>) {
  return (
    <ButtonGroup size="sm" attached variant="outline" role="group" aria-label={label} {...rest}>
      {items.map((it) => {
        const on = it.value === value;
        return (
          <Button
            key={it.value}
            aria-pressed={on}
            onClick={() => onChange(it.value)}
            colorPalette={on ? 'brand' : 'gray'}
            variant={on ? 'subtle' : 'outline'}
            fontWeight={on ? 'semibold' : 'normal'}
            data-testid={`${rest['data-testid'] ?? 'segment'}-${it.value}`}
          >
            {it.icon}
            {it.label}
          </Button>
        );
      })}
    </ButtonGroup>
  );
}
