import type { BarChartPoint, Lang } from '@wargasipil/san-ui-kit';
import { type Bucket, bucketLabel, type Grain } from './figures';
import type { ProductRow, UserRow } from './rows';

// The bars of the chart of each view: sold (the bar) and profit (the line)
// per day, week or month; per medicine (the ten that sold the most, by their
// first word: "Omeprazole"); per cashier.

export const dailyPoints = (days: readonly Bucket[], grain: Grain, lang: Lang): BarChartPoint[] =>
  days.map((b) => ({ label: bucketLabel(b, grain, lang), value: b.sales, line: b.profit }));

export const TOP = 10;

// ChartProps is the chart of the view on show: its title, the period in
// words (for its accessible name) and its bars.
export interface ChartProps {
  title: string;
  range: string;
  data: BarChartPoint[];
  loading?: boolean;
}

export const productPoints = (rows: readonly ProductRow[]): BarChartPoint[] =>
  [...rows]
    .sort((a, b) => b.value - a.value)
    .slice(0, TOP)
    .map((r) => ({ label: r.name.split(' ')[0] ?? r.name, value: r.value, line: r.profit }));

export const userPoints = (rows: readonly UserRow[]): BarChartPoint[] =>
  rows.map((r) => ({ label: r.name, value: r.sales, line: r.profit }));
