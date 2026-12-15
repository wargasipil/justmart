import { Box, Text } from '@chakra-ui/react';

import type { Grain } from '../model/figures';
import { useWords } from '../words';
import { type Period, type Quick, quicks } from '../model/period';
import { CustomRange } from './CustomRange';
import { GrainSwitch } from './GrainSwitch';
import { Sheet } from './Sheet';
import { SheetOption } from './SheetOption';

export interface PeriodSheetProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  period: Period;
  onQuick(q: Exclude<Quick, 'custom'>): void;
  onPeriod(p: Period): void;
  // grain / onGrain add Day / Week / Month (the Daily view).
  grain?: Grain;
  onGrain?(g: Grain): void;
}

// PeriodSheet is the phone's period choice: the quick choices, then the
// kit's DateRangePicker for a range of one's own (it opens its own sheet),
// and on the Daily view Day / Week / Month.
export function PeriodSheet({ open, onOpenChange, period, onQuick, onPeriod, grain, onGrain }: PeriodSheetProps) {
  const { t } = useWords();
  const close = () => onOpenChange(false);
  return (
    <Sheet title={t('ana.period')} open={open} onOpenChange={onOpenChange} data-testid="period-sheet">
      {quicks.map((q) => (
        <SheetOption
          key={q}
          on={period.quick === q}
          onClick={() => {
            onQuick(q);
            close();
          }}
          data-testid={`period-${q}`}
        >
          {t(`ana.quick.${q}`)}
        </SheetOption>
      ))}
      <Box px="3" pt="3" pb="1">
        <Text textStyle="sm" fontWeight={period.quick === 'custom' ? 'semibold' : 'normal'} mb="1.5">
          {t('ana.quick.custom')}
        </Text>
        <CustomRange
          period={period}
          onPeriod={(p) => {
            onPeriod(p);
            close();
          }}
        />
      </Box>
      {grain && onGrain && (
        <Box px="3" pt="4" pb="1">
          <Text textStyle="sm" mb="1.5">
            {t('ana.grain')}
          </Text>
          <GrainSwitch grain={grain} onGrain={onGrain} />
        </Box>
      )}
    </Sheet>
  );
}
