import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react";

import MetricTable, { type MetricTableGroup, type MetricTableSort, ROW_HEADER_SORT } from "./MetricTable";
import { storyDocs } from "../routes/dev/storyDocs";
import { MOBILE, MOBILE_PAGE } from "../screens/viewports";

const DAYS = ["2026-07-30", "2026-07-29", "2026-07-28"].map((key) => ({ key, label: key }));

const SALES: MetricTableGroup = {
  id: "metrics/sales",
  label: "Penjualan",
  columns: [
    { id: "revenue", label: "Pendapatan", kind: "money", sortable: true },
    { id: "cogs", label: "HPP", kind: "money", sortable: true },
    { id: "profit", label: "Laba", kind: "money", sortable: true },
    { id: "sales_count", label: "Transaksi", kind: "count", sortable: true },
  ],
};

const STOCK: MetricTableGroup = {
  id: "metrics/stock/ready",
  label: "Stok siap",
  columns: [
    { id: "units", label: "Unit di stok", kind: "unitsPosition", sortable: true },
    { id: "value", label: "Nilai stok", kind: "position", sortable: true },
  ],
};

const CELLS: Record<string, Record<string, Record<string, number>>> = {
  "metrics/sales": {
    "2026-07-30": { revenue: 880_000, cogs: 610_000, profit: 270_000, sales_count: 8 },
    "2026-07-29": { revenue: 2_100_000, cogs: 1_340_000, profit: 760_000, sales_count: 19 },
    "2026-07-28": { revenue: 1_250_000, cogs: 800_000, profit: 450_000, sales_count: 12 },
  },
  "metrics/stock/ready": {
    "2026-07-30": { units: 540, value: 8_640_000 },
    "2026-07-29": { units: 590, value: 9_440_000 },
    "2026-07-28": { units: 640, value: 10_240_000 },
  },
};

const value = (row: string, group: string, column: string): number | undefined => CELLS[group]?.[row]?.[column];

const PRODUCTS = [
  { key: "p1", label: "Paracetamol 500 mg" },
  { key: "p2", label: "Amoxicillin 500 mg kapsul — strip isi 10, produksi pabrik lokal" },
  { key: "p3", label: "—" },
];

const PRODUCT_CELLS: Record<string, Record<string, number>> = {
  p1: { revenue: 4_200_000, cogs: 2_900_000, profit: 1_300_000, sales_count: 84 },
  p2: { revenue: 1_800_000, cogs: 1_100_000, profit: 700_000, sales_count: 30 },
  p3: { revenue: 950_000, cogs: 700_000, profit: 250_000, sales_count: 11 },
};

const meta = {
  title: "components/data/MetricTable",
  component: MetricTable,
  parameters: storyDocs("metric-table"),
  tags: ["autodocs"],
  argTypes: {
    rows: { control: false },
    groups: { control: false },
    value: { control: false },
    sort: { control: false },
    onSortChange: { control: false },
  },
  args: {
    rows: DAYS,
    groups: [SALES, STOCK],
    value,
    rowHeader: "Hari",
    rowHeaderSortable: true,
    sort: { column: ROW_HEADER_SORT, dir: "desc" },
  },
  // Sorting is a real interaction, so hold it in state rather than freezing it.
  render: (args) => {
    function Demo() {
      const [sort, setSort] = useState<MetricTableSort | null | undefined>(args.sort);
      return <MetricTable {...args} sort={sort} onSortChange={setSort} />;
    }
    return <Demo />;
  },
} satisfies Meta<typeof MetricTable>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Rows are periods: two metrics, each a group of columns. The row header itself sorts (by the period); every figure
 * column sorts too — a new column largest first, a second click flips it. The caller sends the sort to the server.
 */
export const Periods: Story = {};

/**
 * Rows are entities, ranked by a figure. Names arrive already resolved; one still loading reads "—" (never a raw id),
 * and a long name is cut with the whole name in the cell's title.
 */
export const Entities: Story = {
  args: {
    rows: PRODUCTS,
    groups: [SALES],
    value: (row, _group, column) => PRODUCT_CELLS[row]?.[column],
    rowHeader: "Produk",
    rowHeaderSortable: false,
    sort: { column: "metrics/sales|revenue", dir: "desc" },
  },
};

/** A figure the server did not carry reads "—", never 0; a real zero reads 0 (or Rp 0). */
export const MissingFigures: Story = {
  args: {
    value: (row, group, column) => (row === "2026-07-29" ? undefined : row === "2026-07-28" ? 0 : value(row, group, column)),
  },
};

/** A read-only table: no `onSortChange`, so no header is clickable. */
export const ReadOnly: Story = {
  render: (args) => <MetricTable {...args} onSortChange={undefined} />,
};

export const Loading: Story = {
  args: { isLoading: true, rows: [] },
};

/** Nothing in the range: the headers stay, the body says so. */
export const Empty: Story = {
  args: { rows: [], emptyText: "Tidak ada data dalam rentang ini." },
};

/** Phone (below md): no columns, one block per row — its name, then a line per figure under each metric's heading. */
export const Phone: Story = {
  globals: MOBILE,
  parameters: MOBILE_PAGE,
};
