import { DateRangePicker, fromIsoDate, toDateValue, todayOf } from '@wargasipil/san-ui-kit';
import { useWords } from '../words';
import { customPeriod, type Period } from '../model/period';

export interface CustomRangeProps {
  period: Period;
  onPeriod(p: Period): void;
  // open opens its calendar at once (Custom range was just chosen).
  open?: boolean;
  onOpenChange?(open: boolean): void;
  w?: string;
}

// CustomRange is the kit's DateRangePicker for a range of the user's own,
// up to today (at most 366 days: customPeriod keeps the last ones). Applying
// a range makes it the period.
export function CustomRange({ period, onPeriod, open, onOpenChange, w }: CustomRangeProps) {
  const { t } = useWords();
  return (
    <DateRangePicker
      label={t('ana.customPick')}
      value={[toDateValue(period.start), toDateValue(period.end)]}
      onValueChange={({ iso }) => {
        if (!iso) return;
        const [a, b] = iso.map(fromIsoDate);
        if (a && b) onPeriod(customPeriod(a, b));
      }}
      max={toDateValue(todayOf())}
      presets={[]}
      defaultOpen={open}
      onOpenChange={({ open: o }) => onOpenChange?.(o)}
      css={w ? { width: w } : undefined}
      data-testid="custom-range"
    />
  );
}
