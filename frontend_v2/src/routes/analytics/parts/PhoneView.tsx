import { Button, HStack, Stack } from '@chakra-ui/react';
import { AppShell} from '@wargasipil/san-ui-kit';
import { ArrowDownWideNarrowIcon, ArrowUpNarrowWideIcon, CalendarIcon, DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import type { ChartProps } from '../model/chartData';
import { todayOf } from '@wargasipil/san-ui-kit';
import { useWords } from '../words';
import { quickPeriod } from '../model/period';
import { type Tables, withSpec } from '../tables';
import type { AnalyticsState } from '../useAnalytics';
import { ChartCard } from './ChartCard';
import { PeriodSheet } from './PeriodSheet';
import { SortSheet } from './SortSheet';
import { Tiles } from './Tiles';
import { usePeriodText } from './usePeriodText';
import { ViewChips } from './ViewChips';
import { ViewTable } from './ViewTable';

export interface PhoneViewProps {
  s: AnalyticsState;
  tables: Tables;
  chart: ChartProps;
  onExport(): void;
}

// PhoneView is the page on a phone (the accepted phone design): the views as
// chips, the period and the sort as two buttons that open bottom sheets,
// the tiles two a row in short money, then on Daily the chart and on every
// view the rows as cards. Export CSV sits in the top bar's "...".
export function PhoneView({ s, tables, chart, onExport }: PhoneViewProps) {
  const { t } = useWords();
  const [sheet, setSheet] = useState<'period' | 'sort' | null>(null);
  const periodText = usePeriodText(s.period, true);
  const daily = s.view === 'daily';
  const onOpen = (which: 'period' | 'sort') => (o: boolean) => setSheet(o ? which : null);

  return (
    <Stack gap="3">
      <AppShell.PageActions
        more={[{ value: 'export', label: t('ana.export'), icon: <DownloadIcon />, onSelect: onExport }]}
        phoneOnly
      />
      <ViewChips view={s.view} onView={s.setView} />
      <HStack gap="2">
        <Button flex="1" variant="outline" bg="surface" onClick={() => setSheet('period')} data-testid="phone-period">
          <CalendarIcon />
          {periodText}
        </Button>
        {withSpec(tables, s.view, (spec) => {
          const col = spec.columns.find((c) => c.key === spec.sort?.key);
          const Icon = spec.sort && !spec.sort.desc ? ArrowUpNarrowWideIcon : ArrowDownWideNarrowIcon;
          return (
            <Button variant="outline" bg="surface" onClick={() => setSheet('sort')} aria-label={`${t('ana.sort')}: ${col?.header ?? ''}`} data-testid="phone-sort">
              <Icon />
              {col?.header ?? t('ana.sort')}
            </Button>
          );
        })}
      </HStack>
      <Tiles compared={s.compared} period={s.period} short only={daily ? undefined : ['sales', 'profit']} />
      {daily && <ChartCard {...chart} height={150} />}
      {withSpec(tables, s.view, (spec) => (
        <ViewTable spec={spec} hidden={s.hidden} phone />
      ))}
      <PeriodSheet
        open={sheet === 'period'}
        onOpenChange={onOpen('period')}
        period={s.period}
        onQuick={(q) => s.setPeriod(quickPeriod(q, todayOf()))}
        onPeriod={s.setPeriod}
        grain={daily ? s.grain : undefined}
        onGrain={daily ? s.setGrain : undefined}
      />
      {withSpec(tables, s.view, (spec) => (
        <SortSheet
          open={sheet === 'sort'}
          onOpenChange={onOpen('sort')}
          columns={spec.columns.filter((c) => c.value)}
          sort={spec.sort}
          onSort={spec.onSort}
        />
      ))}
    </Stack>
  );
}
