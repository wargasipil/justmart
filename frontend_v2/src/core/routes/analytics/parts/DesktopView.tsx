import { HStack, Stack } from '@chakra-ui/react';
import { useState } from 'react';
import { type Tables, withSpec } from '../tables';
import type { AnalyticsState } from '../useAnalytics';
import type { ChartProps } from '../model/chartData';
import { ChartCard } from './ChartCard';
import { FilterButton, FilterChips } from './FilterControls';
import { ProductsUnavailable } from './ProductsUnavailable';
import type { MoreMenuProps } from './MoreMenu';
import { PeriodControls } from './PeriodControls';
import { Tiles } from './Tiles';
import { ViewActions } from './ViewActions';
import { ViewTable } from './ViewTable';
import { ViewTabs } from './ViewTabs';

export interface DesktopViewProps {
  s: AnalyticsState;
  tables: Tables;
  chart: ChartProps;
  more: MoreMenuProps;
}

// DesktopView is the page from `md` on, as the design: the tabs under the
// title, then
//   - Daily: the toolbar on the grey page (period, Day / Week / Month, and
//     at the end Chart / Table and "..."), the four tiles, then the chart
//     card or the table card;
//   - Products and Users: one white card with the toolbar (period, search,
//     Chart / Table, "...") and the sortable table (or the chart).
export function DesktopView({ s, tables, chart, more }: DesktopViewProps) {
  const [picking, setPicking] = useState(false);
  const period = (
    <>
      <PeriodControls s={s} picking={picking} onPicking={setPicking} />
      <FilterButton filters={s.filters} onFilter={s.setFilter} onClear={() => s.setFilters({ user: '', product: '', customer: '' })} />
    </>
  );
  const chips = <FilterChips filters={s.filters} onFilter={s.setFilter} />;
  const actions = <ViewActions s={s} more={more} />;
  const table = (inCard: boolean) =>
    withSpec(tables, s.view, (spec) => (
      <ViewTable spec={spec} hidden={s.hidden} phone={false} toolbar={inCard ? period : undefined} actions={inCard ? actions : undefined} />
    ));

  return (
    <>
      <ViewTabs view={s.view} onView={s.setView} />
      {s.view === 'daily' ? (
        <Stack gap="4">
          <HStack gap="2" wrap="wrap" data-testid="toolbar">
            {period}
            {actions}
          </HStack>
          {chips}
          <Tiles compared={s.compared} period={s.period} basis={s.basis} />
          {s.mode === 'chart' ? <ChartCard {...chart} /> : table(false)}
        </Stack>
      ) : s.productsUnavailable ? (
        <Stack gap="4">
          <HStack gap="2" wrap="wrap" data-testid="toolbar">
            {period}
          </HStack>
          {chips}
          <ProductsUnavailable onClear={() => s.setFilter('customer', '')} />
        </Stack>
      ) : (
        <Stack gap="3">
          {chips}
          {s.mode === 'table' ? (
            table(true)
          ) : (
            <ChartCard
              {...chart}
              height={260}
              toolbar={
                <>
                  {period}
                  {actions}
                </>
              }
            />
          )}
        </Stack>
      )}

    </>
  );
}
