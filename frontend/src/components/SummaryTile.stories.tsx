import { SimpleGrid } from "@chakra-ui/react";
import type { Meta, StoryObj } from "@storybook/react";

import SummaryTile from "./SummaryTile";
import { storyDocs } from "../routes/dev/storyDocs";

const meta = {
  title: "components/layout/SummaryTile",
  component: SummaryTile,
  parameters: storyDocs("summary-tile"),
  tags: ["autodocs"],
  args: { label: "Ready stock", value: "12.480" },
} satisfies Meta<typeof SummaryTile>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

/**
 * The real shape: a `SimpleGrid` directly under `<PageHeader>` and above the
 * tabs. One figure per tile — a count and its valuation are two cells side by
 * side, not a value with a subtitle, so they stay comparable down the row.
 */
export const SummaryRow: Story = {
  render: () => (
    <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
      <SummaryTile label="Ready stock" value="12.480" />
      <SummaryTile label="Ready value" value="Rp 184.320.000" />
      <SummaryTile label="Ongoing stock" value="3.200" />
      <SummaryTile label="Ongoing value" value="Rp 41.900.000" />
    </SimpleGrid>
  ),
};

/**
 * `tone="danger"` — a Keuangan balance below zero. Only the number turns red;
 * the card stays the same so the row still reads as one strip.
 */
export const Danger: Story = {
  render: () => (
    <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
      <SummaryTile label="Total balance" value="Rp 48.750.000" />
      <SummaryTile label="E-wallet" value="-Rp 1.250.000" tone="danger" />
    </SimpleGrid>
  ),
};

/**
 * `caption` — a muted line saying what the figure is OF, never a second figure. The analytics headline names the
 * metric (two metrics both have a COGS) and the day a position stands on.
 */
export const WithCaption: Story = {
  render: () => (
    <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
      <SummaryTile label="HPP" value="Rp 12.400.000" caption="Penjualan" />
      <SummaryTile label="HPP" value="Rp 11.900.000" caption="Penjualan produk" />
      <SummaryTile label="Unit di stok" value="12.480" caption="Stok siap · per 9 Des 2026" />
    </SimpleGrid>
  ),
};

/** Empty date range / fresh install. Renders "0", never a blank. */
export const ZeroState: Story = {
  render: () => (
    <SimpleGrid columns={{ base: 1, sm: 2, lg: 4 }} gap={3}>
      <SummaryTile label="Ready stock" value="0" />
      <SummaryTile label="Ready value" value="Rp 0" />
    </SimpleGrid>
  ),
};
