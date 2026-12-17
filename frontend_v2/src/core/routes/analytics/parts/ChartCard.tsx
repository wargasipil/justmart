import { Box, Heading, HStack } from '@chakra-ui/react';
import { BarChart, type BarChartPoint} from '@wargasipil/san-ui-kit';
import type { ReactNode } from 'react';
import { compact } from '../model/format';
import { useWords } from '../words';

export interface ChartCardProps {
  title: string;
  // range names the period in the chart's accessible name.
  range: string;
  data: BarChartPoint[];
  height?: number;
  loading?: boolean;
  // toolbar is a row of controls at the top of the card (the Products and
  // Users views keep their toolbar in the card in both modes).
  toolbar?: ReactNode;
}

// ChartCard is the chart in its white card: the title on the left, the
// legend (Sold, Profit) on the right, the kit's BarChart with its axis in
// short money ("4 jt") below: sold as bars, profit as the line.
export function ChartCard({ title, range, data, height = 220, toolbar, loading = false }: ChartCardProps) {
  const i18n = useWords();
  const { t } = i18n;
  return (
    <Box bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p={{ base: '3', md: '4' }} data-testid="chart-card">
      {toolbar && (
        <HStack gap="2" wrap="wrap" mb="4">
          {toolbar}
        </HStack>
      )}
      <Box position="relative">
        <Heading as="h2" textStyle="sm" fontWeight="semibold" position={{ md: 'absolute' }} top="0" left="0" mb={{ base: '2', md: '0' }}>
          {title}
        </Heading>
        <BarChart
          label={t('ana.chart.label', { title, range })}
          data={data}
          axis
          legend={{ bar: t('ana.chart.sales'), line: t('ana.chart.profit') }}
          format={(v) => compact(i18n, v)}
          height={height}
          loading={loading}
        />
      </Box>
    </Box>
  );
}
