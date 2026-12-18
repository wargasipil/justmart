import { Button, HStack, Stack } from '@chakra-ui/react';
import { AppShell} from '@wargasipil/san-ui-kit';
import { ArrowDownWideNarrowIcon, ArrowUpNarrowWideIcon, CalendarIcon, DownloadIcon, FilterIcon } from 'lucide-react';
import { useState } from 'react';
import type { ChartProps } from '../model/chartData';
import { todayOf } from '@wargasipil/san-ui-kit';
import { useWords } from '../words';
import { quickPeriod } from '../model/period';
import { type Tables, withSpec } from '../tables';
import type { AnalyticsState } from '../useAnalytics';
import { ChartCard } from './ChartCard';
import { FilterChips, FilterSheet } from './FilterControls';
import { ProductsUnavailable } from './ProductsUnavailable';
import { filtersOn } from '../model/filters';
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
  const [sheet, setSheet] = useState<'period' | 'sort' | 'filter' | null>(null);
  const periodText = usePeriodText(s.period, true);
  const daily = s.view === 'daily';
  const onOpen = (which: 'period' | 'sort' | 'filter') => (o: boolean) => setSheet(o ? which : null);
  const nOn = filtersOn(s.filters);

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
        <Button
          variant="outline"
          bg="surface"
          onClick={() => setSheet('filter')}
          aria-label={nOn > 0 ? `${t('ana.filter.button')} · ${nOn}` : t('ana.filter.button')}
          data-testid="phone-filter"
        >
          <FilterIcon />
          {nOn > 0 ? String(nOn) : null}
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
      <FilterChips filters={s.filters} onFilter={s.setFilter} />
      <Tiles compared={s.compared} period={s.period} short only={daily ? undefined : ['sales', 'profit']} basis={s.basis} />
      {daily && <ChartCard {...chart} height={150} />}
      {s.productsUnavailable ? (
        <ProductsUnavailable onClear={() => s.setFilter('customer', '')} />
      ) : (
        withSpec(tables, s.view, (spec) => <ViewTable spec={spec} hidden={s.hidden} phone />)
      )}
      <FilterSheet
        open={sheet === 'filter'}
        onOpenChange={onOpen('filter')}
        filters={s.filters}
        onFilter={s.setFilter}
        onClear={() => s.setFilters({ user: '', product: '', customer: '' })}
      />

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
