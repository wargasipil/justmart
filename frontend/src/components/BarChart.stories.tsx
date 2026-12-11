import type { Meta, StoryObj } from "@storybook/react";
import { expect, waitFor } from "storybook/test";

import BarChart, { barChartHeight } from "./BarChart";
import ChartCard from "./ChartCard";
import { storyDocs } from "../routes/dev/storyDocs";
import { MOBILE, MOBILE_PAGE } from "../screens/viewports";

// Rows in the TABLE's order (ranked by revenue, largest first) — the chart keeps it, top to bottom.
const DATA = [
  { name: "Paracetamol 500 mg", revenue: 4_200_000, cogs: 2_900_000, profit: 1_300_000 },
  { name: "Minyak Kayu Putih 60 ml", revenue: 2_640_000, cogs: 1_980_000, profit: 660_000 },
  { name: "Amoxicillin 500 mg kapsul strip isi 10", revenue: 1_800_000, cogs: 1_100_000, profit: 700_000 },
  { name: "Vitamin C 1000 mg", revenue: 1_420_000, cogs: 860_000, profit: 560_000 },
  { name: "Plester Luka", revenue: 380_000, cogs: 210_000, profit: 170_000 },
];

const meta = {
  title: "components/data/BarChart",
  component: BarChart,
  parameters: storyDocs("bar-chart"),
  tags: ["autodocs"],
  argTypes: { data: { control: false }, series: { control: false } },
  args: { data: DATA, labelKey: "name", money: true, series: [{ dataKey: "revenue", label: "Pendapatan" }] },
  // Always inside its frame, sized by barChartHeight so every row keeps the same band.
  render: (args) => (
    <ChartCard title="Uang" height={barChartHeight(args.data.length, args.series.length)}>
      <BarChart {...args} />
    </ChartCard>
  ),
} satisfies Meta<typeof BarChart>;

export default meta;
type Story = StoryObj<typeof meta>;

/** One series, in the table's ranking. A long name is cut on the axis; the tooltip shows it whole. */
export const SingleSeries: Story = {};

/**
 * Several series share each row's band, side by side, with a legend. Revenue keeps slot 0 (blue), as on every chart;
 * at most four series — a fifth would need a generated hue, so the report splits the chart instead.
 */
export const MultiSeries: Story = {
  args: {
    series: [
      { dataKey: "revenue", label: "Pendapatan", colorIndex: 0 },
      { dataKey: "cogs", label: "HPP", colorIndex: 1 },
      { dataKey: "profit", label: "Laba", colorIndex: 2 },
    ],
  },
};

/** Counts rather than money: the tooltip drops the currency. */
export const NonMoney: Story = {
  args: {
    money: false,
    data: DATA.map((d) => ({ name: d.name, sold: Math.round(d.revenue / 25_000) })),
    series: [{ dataKey: "sold", label: "Unit terjual" }],
  },
};

/**
 * A count of a few per row, as a cashier's refunds are: `allowDecimals={false}`, so the value axis reads 0, 1, 2 and
 * never the 0.5 or 1.5 a refund cannot be, nor stretches to 0–4 (where the longest bar would stop at half the chart).
 * The analytics report passes it for every stat type but a ratio.
 */
export const WholeNumbers: Story = {
  args: {
    money: false,
    allowDecimals: false,
    data: DATA.map((d, i) => ({ name: d.name, refunds: [2, 1, 1, 0, 0][i] ?? 0 })),
    series: [{ dataKey: "refunds", label: "Refund" }],
  },
  play: async ({ canvasElement }) => {
    const ticks = await waitFor(() => {
      const found = [...canvasElement.querySelectorAll(".recharts-xAxis .recharts-cartesian-axis-tick text")];
      expect(found.length).toBeGreaterThan(1);
      return found.map((el) => el.textContent ?? "");
    });
    expect(ticks.filter((tick) => !/^\d+$/.test(tick))).toEqual([]);
    expect(ticks, "one tick per whole step up to the maximum of 2").toEqual(["0", "1", "2"]);
  },
};

/** A phone: the bars run sideways, so the chart fits 390px without scrolling. */
export const Phone: Story = {
  globals: MOBILE,
  parameters: MOBILE_PAGE,
  args: {
    series: [
      { dataKey: "revenue", label: "Pendapatan", colorIndex: 0 },
      { dataKey: "profit", label: "Laba", colorIndex: 2 },
    ],
  },
};

/**
 * Names typed in capitals and digits (a product code), the widest text a shop types. A name is cut by its MEASURED
 * width to the room left of its bar, so every one starts inside the chart — a cut by character count ran these off
 * the left edge, first letters gone. The play checks every name's box against the chart's.
 */
export const ProductCodes: Story = {
  args: {
    data: [
      "RP MXH3MKR5V2 SIRUP 60ML",
      "WWWWWWWWWWWWWWWWWWWWWWWW",
      "PCT-500-STRIP-0042-B",
      "AMX 500MG KAPSUL 10S",
      "OBH COMBI 100ML",
      "MMMMMMMMMMMMMMMMM",
    ].map((name, i) => ({ name, revenue: 3_000_000 - i * 400_000 })),
  },
  play: async ({ canvasElement }) => {
    const ticks = await waitFor(() => {
      const found = canvasElement.querySelectorAll(".recharts-yAxis .recharts-cartesian-axis-tick text");
      expect(found).toHaveLength(6);
      return [...found];
    });
    const offenders = ticks.flatMap((el) => {
      const svg = el.closest("svg")!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const printed = [...el.childNodes].filter((n) => n.nodeName !== "title").map((n) => n.textContent).join("");
      return box.left < svg.left - 1 ? [`"${printed}" starts ${(svg.left - box.left).toFixed(1)}px left of the chart`] : [];
    });
    expect(offenders).toEqual([]);
    // The whole name stays on the tick, for the tooltip a pointer gets on hover.
    expect(ticks.map((el) => el.querySelector("title")?.textContent)).toContain("RP MXH3MKR5V2 SIRUP 60ML");
  },
};
