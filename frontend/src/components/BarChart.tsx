import {
  Bar,
  CartesianGrid,
  Legend,
  BarChart as RechartsBarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { chartTokens, formatAxisTick, seriesColor, tickText } from "../lib/chartTheme";
import { valueTickCount } from "../lib/chartTicks";
import { fitText, textMeasurer } from "../lib/fitText";
import { ChartTooltip, type TrendSeries } from "./TrendChart";

// The app's bar chart, for figures whose rows are ENTITIES (products, cashiers, customers, accounts) rather than
// periods — TrendChart's line reads as a trend, which a ranking is not. Same rules as TrendChart (Charts HARD RULE):
// render it inside <ChartCard>, colours are CHART_SERIES slots (revenue slot 0, never cycled, at most 4 series), the
// axes, grid and tooltip wear Chakra tokens from lib/chartTheme.ts, and there is never a second value axis.
//
// The bars run SIDEWAYS, one band per row, top to bottom IN THE ORDER GIVEN: that order is the table's ranking, so the
// chart and the table read the same way down. A long name has room on the left (and is cut, with the whole name in the
// tooltip), and a phone gets a readable chart without scrolling sideways. Size the card with `barChartHeight` so every
// row keeps the same band whatever the page size.
export type BarSeries = TrendSeries;

type Row = Record<string, string | number>;

type Props = {
  data: Row[];
  /** Row key for the category axis (the row's name). */
  labelKey: string;
  series: BarSeries[];
  /** Currency values: compact on the axis, exact in the tooltip. */
  money?: boolean;
  /** Overrides the tooltip's exact value (e.g. a percentage); default by `money`. */
  formatValue?: (value: number) => string;
  /** Overrides the axis tick; default compact (formatAxisTick). */
  formatTick?: (value: number) => string;
  /**
   * False for figures that are whole numbers (a count, units, Rupiah): the value axis then never ticks at 0.5, and a
   * small maximum gets one tick per whole step (0, 1, 2) instead of an axis stretched to 0–4.
   */
  allowDecimals?: boolean;
};

/** The category axis's width: a longer name is cut to fit it, with "…" (the tooltip and the tick's title hold it all). */
const LABEL_WIDTH = 128;
/** Air between the chart's left edge and the widest name. */
const LABEL_PAD = 4;
const MARGIN = { top: 4, right: 12, left: 0, bottom: 0 };

/** The card height that gives every row the same band: one bar per series, plus room for the axis and legend. */
export function barChartHeight(rows: number, series: number): string {
  const band = Math.max(1, series) * 10 + 14;
  const chrome = 40 + (series > 1 ? 24 : 0);

  return `${Math.max(160, rows * band + chrome)}px`;
}

// Widths of tick text, in the tick's own font size (one canvas, cached per name).
const measureTick = textMeasurer(chartTokens.fontSize);

/**
 * A row's name on the category axis: ONE line, cut by its measured WIDTH to the room left of the tick (the axis width
 * less the tick's own offset), the whole name as its SVG title. Recharts' own tick wraps a long name onto a second line
 * at the axis width, which spills into the next row's band; a cut by character count overflows the chart's left edge
 * as soon as the name is capitals or digits (a product code), which are a third wider than lowercase.
 */
function CategoryTick({ x = LABEL_WIDTH, y, payload }: { x?: number; y?: number; payload?: { value?: unknown } }) {
  const name = String(payload?.value ?? "");
  const room = Math.max(0, x - MARGIN.left - LABEL_PAD);
  return (
    <text x={x} y={y} dy={4} textAnchor="end" {...tickText}>
      <title>{name}</title>
      {fitText(name, room, measureTick)}
    </text>
  );
}

export default function BarChart({ data, labelKey, series, money, formatValue, formatTick, allowDecimals = true }: Props) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <RechartsBarChart
        data={data}
        layout="vertical"
        margin={MARGIN}
        barCategoryGap={6}
        barGap={2}
      >
        {/* Vertical only + dashed: the grid marks the value scale, it isn't a mark. */}
        <CartesianGrid stroke={chartTokens.grid} strokeDasharray="4 4" horizontal={false} />
        <XAxis
          type="number"
          tickLine={false}
          axisLine={{ stroke: chartTokens.grid }}
          tick={tickText}
          tickMargin={6}
          tickFormatter={formatTick ?? formatAxisTick}
          allowDecimals={allowDecimals}
          tickCount={valueTickCount(data, series.map((s) => s.dataKey), allowDecimals)}
        />
        <YAxis
          type="category"
          dataKey={labelKey}
          width={LABEL_WIDTH}
          tickLine={false}
          axisLine={false}
          interval={0}
          tick={<CategoryTick />}
        />
        <Tooltip cursor={{ fill: chartTokens.band }} content={<ChartTooltip money={money} format={formatValue} />} />
        {series.length > 1 && (
          <Legend
            iconType="square"
            iconSize={10}
            wrapperStyle={{ fontSize: chartTokens.fontSize, paddingTop: 4 }}
            // Legend text wears a text token — identity is carried by the swatch.
            formatter={(value) => <span style={{ color: chartTokens.tick }}>{String(value)}</span>}
          />
        )}
        {series.map((s, i) => (
          <Bar
            key={s.dataKey}
            dataKey={s.dataKey}
            name={s.label}
            fill={seriesColor(s.colorIndex ?? i)}
            radius={[0, 3, 3, 0]}
            maxBarSize={18}
            isAnimationActive={false}
          />
        ))}
      </RechartsBarChart>
    </ResponsiveContainer>
  );
}
