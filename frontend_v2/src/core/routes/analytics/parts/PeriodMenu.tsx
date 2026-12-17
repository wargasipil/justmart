import { Button, Menu, Portal } from '@chakra-ui/react';

import { CalendarIcon, ChevronDownIcon } from 'lucide-react';
import { useWords } from '../words';
import { type Period, type Quick, quicks } from '../model/period';
import { usePeriodText } from './usePeriodText';

export interface PeriodMenuProps {
  period: Period;
  onQuick(q: Exclude<Quick, 'custom'>): void;
  // onCustom shows the range picker (the period stays until a range is applied).
  onCustom(): void;
}

// PeriodMenu is the toolbar's period button ("14 hari terakhir · 1–14 Des"):
// the quick choices, then Custom range, which opens the kit's DateRangePicker.
export function PeriodMenu({ period, onQuick, onCustom }: PeriodMenuProps) {
  const { t } = useWords();
  const text = usePeriodText(period);
  return (
    <Menu.Root positioning={{ placement: 'bottom-start' }}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="outline" bg="surface" aria-label={`${t('ana.period')}: ${text}`} data-testid="period">
          <CalendarIcon />
          {text}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="52">
            <Menu.RadioItemGroup
              value={period.quick}
              onValueChange={({ value }) => (value === 'custom' ? onCustom() : onQuick(value as Exclude<Quick, 'custom'>))}
            >
              {[...quicks, 'custom' as const].map((q) => (
                <Menu.RadioItem key={q} value={q} data-testid={`period-${q}`}>
                  {t(`ana.quick.${q}`)}
                  <Menu.ItemIndicator />
                </Menu.RadioItem>
              ))}
            </Menu.RadioItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
