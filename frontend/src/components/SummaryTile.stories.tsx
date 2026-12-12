import { Box, SimpleGrid, Stack } from "@chakra-ui/react";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, waitFor } from "storybook/test";

import SummaryTile from "./SummaryTile";
import { formatFigure } from "../lib/analytics/figures";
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

// The widest figures a tile holds: billions to trillions of rupiah, below zero too, in both languages' formats.
const WIDE = [
  { label: "Saldo akhir", value: formatFigure("money", 14_537_036_892, "id") },
  { label: "Saldo akhir", value: formatFigure("money", -1_234_567_890, "id") },
  { label: "Uang masuk", value: formatFigure("money", 9_999_999_999_999, "id") },
  { label: "Uang keluar", value: formatFigure("money", -9_999_999_999_999, "id") },
  { label: "Closing balance", value: formatFigure("money", 14_537_036_892, "en") },
  { label: "Money out", value: formatFigure("money", -9_999_999_999_999, "en") },
  { label: "Transaksi", value: formatFigure("count", 12_480, "id") },
  { label: "Pendapatan", value: formatFigure("money", 0, "id") },
];

/** Every value tile under `root`: its <dd>, the printed figure inside it, its printed lines and its font size in px. */
function valueTiles(root: HTMLElement) {
  return [...root.querySelectorAll("dd:first-of-type")].map((dd) => {
    const text = dd.firstElementChild as HTMLElement;
    const s = getComputedStyle(dd);
    const lines = Math.round(text.getBoundingClientRect().height / parseFloat(s.lineHeight));
    return { dd: dd as HTMLElement, text, lines, px: parseFloat(s.fontSize) };
  });
}

/**
 * Two tiles a row on a phone (the analytics headline): a 390 px phone leaves 366 px for the row, a 360 px one 336 px.
 * A figure wider than its tile shrinks to fit on ONE line, minus sign and currency included, never below the label's
 * 12 px; one that fits keeps the full size. Never cut, never broken after its minus sign (it read as positive), never
 * past the tile's edge. The play checks every value in both rows.
 */
export const PhoneTwoARow: Story = {
  render: () => (
    <Stack gap={6}>
      {[366, 336].map((w) => (
        <SimpleGrid key={w} columns={2} gap={3} w={`${w}px`} data-testid={`row-${w}`}>
          {WIDE.map((t) => (
            <SummaryTile key={t.value} label={t.label} value={t.value} tone={t.value.startsWith("-") ? "danger" : "default"} />
          ))}
        </SimpleGrid>
      ))}
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const tiles = await waitFor(() => {
      const found = valueTiles(canvasElement);
      expect(found).toHaveLength(WIDE.length * 2);
      return found;
    });
    for (const t of tiles) {
      const figure = t.dd.getAttribute("title") ?? "";
      const at = `${figure} at ${t.px}px: printed ${t.text.getBoundingClientRect().width.toFixed(1)} x ${t.text.getBoundingClientRect().height.toFixed(1)} in ${t.dd.getBoundingClientRect().width.toFixed(1)}`;
      expect(WIDE.map((w) => w.value), "the title is the whole figure").toContain(figure);
      expect(t.text.textContent, "the figure is printed whole").toBe(figure);
      expect(t.lines, `${at}: one line`).toBe(1);
      expect(t.text.getBoundingClientRect().width, `${at}: inside its tile`).toBeLessThanOrEqual(t.dd.getBoundingClientRect().width + 0.5);
      expect(t.px, `${at}: never below the label's size`).toBeGreaterThanOrEqual(12);
    }
    // What fits keeps the full size; only the wide ones shrink.
    for (const t of tiles.filter((x) => ["12.480", "Rp\u00a00"].includes(x.dd.getAttribute("title") ?? ""))) expect(t.px).toBe(20);
    for (const t of tiles.filter((x) => (x.dd.getAttribute("title") ?? "").length >= 20)) expect(t.px).toBeLessThan(20);
  },
};

/**
 * Past the floor: a figure too wide for its tile even at 12 px (no shop's figure, typed by hand: a number this long is
 * past what a JS number holds exactly, but a tile must still hold it). Its currency takes a line of its own and the
 * number stays whole on the next; nothing is cut and nothing runs out.
 */
export const TooWideEvenAtTheFloor: Story = {
  args: { label: "Uang masuk", value: "-Rp\u00a09.999.999.999.999.999" },
  render: (args) => (
    <Box w="160px">
      <SummaryTile {...args} />
    </Box>
  ),
  play: async ({ canvasElement }) => {
    const t = await waitFor(() => {
      const found = valueTiles(canvasElement);
      expect(found).toHaveLength(1);
      return found[0];
    });
    expect(t.px, "shrunk to the floor").toBe(12);
    expect(t.lines, "the currency, then the number").toBe(2);
    const [currency, number] = [...t.text.querySelectorAll("span")];
    expect(currency.textContent?.trim()).toBe("-Rp");
    expect(number.textContent).toBe("9.999.999.999.999.999");
    expect(number.getBoundingClientRect().top, "the number on the line below the currency").toBeGreaterThan(currency.getBoundingClientRect().top);
    expect(number.getBoundingClientRect().right, "the number whole inside the tile").toBeLessThanOrEqual(t.dd.getBoundingClientRect().right + 0.5);
  },
};
