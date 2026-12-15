import { todayOf } from '@wargasipil/san-ui-kit';
import { quickPeriod } from '../model/period';
import type { AnalyticsState } from '../useAnalytics';
import { CustomRange } from './CustomRange';
import { GrainSwitch } from './GrainSwitch';
import { PeriodMenu } from './PeriodMenu';

export interface PeriodControlsProps {
  s: AnalyticsState;
  // picking: Custom range was just chosen, so its calendar opens.
  picking: boolean;
  onPicking(on: boolean): void;
}

// PeriodControls are the start of the toolbar: the period button, the range
// picker while the period is a custom one (or one is being picked) and, on
// the Daily view, Day / Week / Month.
export function PeriodControls({ s, picking, onPicking }: PeriodControlsProps) {
  return (
    <>
      <PeriodMenu period={s.period} onQuick={(q) => s.setPeriod(quickPeriod(q, todayOf()))} onCustom={() => onPicking(true)} />
      {(picking || s.period.quick === 'custom') && (
        <CustomRange
          key={picking ? 'picking' : 'shown'}
          period={s.period}
          onPeriod={(p) => {
            s.setPeriod(p);
            onPicking(false);
          }}
          open={picking}
          onOpenChange={(o) => !o && onPicking(false)}
          w="15rem"
        />
      )}
      {s.view === 'daily' && <GrainSwitch grain={s.grain} onGrain={s.setGrain} />}
    </>
  );
}
