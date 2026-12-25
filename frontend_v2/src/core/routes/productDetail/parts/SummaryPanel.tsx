import { Box, Link as ChakraLink, SimpleGrid } from "@chakra-ui/react";
import { DetailPage, FactList, SummaryTiles } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import type { Batch } from "@gen/inventory_iface/v1/batch_pb";
import { ExpiryDefault, type Product } from "@gen/inventory_iface/v1/product_pb";

import { hasNoExpiry } from "../../../lib/expiry";
import { baseUnitsIn, costForUnit, costUnitsOf, count, day, daysUntil, expiryLevel, marginText, money, signed } from "../format";
import { useCategoryRefs, useManufacturerRefs } from "../queries";

// SummaryPanel is the first tab (kit rule 5): tiles that answer what people
// open the page for (stock on hand and on order with their value at cost, the
// selling price against the last cost, the nearest expiry), then the plain
// facts the old page's Information card held.
export function SummaryPanel({ product: p, nearest }: { product: Product; nearest?: Batch }) {
  const { t } = useTranslation();
  const tx = (k: string, o: Record<string, unknown> = {}) => t(`v2.productDetail.${k}`, o);
  const base = p.units.find((u) => u.isBase);
  const baseUnit = base?.name || p.unit;
  const sell = base?.sellPrice ?? p.unitPrice;
  const margin = marginText(sell, p.referenceCost);
  const categories = useCategoryRefs(p.categoryId ? [p.categoryId] : []);
  const makers = useManufacturerRefs(p.manufacturerId ? [p.manufacturerId] : []);
  const category = categories.get(p.categoryId);
  const maker = makers.get(p.manufacturerId);
  const noExpiry = !!nearest && hasNoExpiry(nearest);
  const level = nearest && !noExpiry ? expiryLevel(daysUntil(nearest.expiryDate)) : null;

  const link = (to: string, text: string): ReactNode => (
    <ChakraLink asChild color="brand.fg">
      <Link to={to}>{text}</Link>
    </ChakraLink>
  );

  return (
    <DetailPage.Panel value="summary">
      {/* The panel is as wide as the page leaves it: the full product page at
          1024-1280 px, the products list's side panel, a phone. Tiles and the
          two fact lists are laid out by the panel's own width (a container
          query), so a value is never cut ("Rp 1…", "16 Jun 2…"). */}
      <Box containerType="inline-size">
        <SummaryTiles.Root mb="4" css={tileColumns}>
          <SummaryTiles.Tile
            label={t("inventory.products.summary.ready")}
            value={<TileValue value={count(p.readyStock)} unit={baseUnit} />}
            context={tx("tile.worth", { value: money(p.stockValuation) })}
          />
          <SummaryTiles.Tile
            label={t("inventory.products.summary.onOrder")}
            value={<TileValue value={count(p.onOrderStock)} unit={baseUnit} />}
            context={p.onOrderStock > 0n ? tx("tile.worth", { value: money(p.onOrderValuation) }) : tx("tile.nothingOnOrder")}
          />
          <SummaryTiles.Tile
            label={tx("tile.price")}
            value={<TileValue value={money(sell)} unit={`/ ${baseUnit}`} />}
            context={margin ? tx("tile.priceContext", { cost: money(p.referenceCost), margin }) : tx("tile.noCost")}
          />
          <SummaryTiles.Tile
            label={tx("tile.expiry")}
            value={
              <TileValue value={!nearest ? "—" : noExpiry ? t("inventory.batches.noExpiry") : day(nearest.expiryDate)} />
            }
            context={
              nearest
                ? tx("tile.expiryContext", { qty: count(nearest.currentQuantity), unit: baseUnit, batch: nearest.batchNumber || "—" })
                : tx("tile.noStock")
            }
            tone={level === "urgent" ? "danger" : level === "soon" ? "warning" : "neutral"}
          />
        </SummaryTiles.Root>
        <SimpleGrid css={factColumns} gap="3">
          <FactList
            css={factRows}
            title={t("inventory.products.infoSection")}
            items={[
              { id: "sku", label: t("inventory.products.sku"), value: p.sku },
              {
                id: "category",
                label: tx("facts.category"),
                value: category
                  ? link(`/products/categories/${category.id}`, category.name)
                  : tx("facts.uncategorized"),
              },
              { id: "unit", label: t("inventory.products.baseUnit"), value: baseUnit },
              {
                id: "maker",
                label: t("inventory.products.manufacturer"),
                value: maker ? link(`/inventory/manufacturers/${maker.id}`, `${maker.code} · ${maker.name}`) : "—",
              },
              { id: "expiry", label: t("inventory.products.expiryDefault"), value: expiryDefaultText(t, p) },
            ]}
          />
          <FactList
            css={factRows}
            title={t("v2.productDetail.tab.history")}
            items={[
              { id: "cost", label: t("inventory.products.lastCost"), value: lastCostText(t, p) },
              {
                id: "restock",
                label: t("inventory.products.lastRestock"),
                value: p.lastRestockDate
                  ? [day(p.lastRestockDate), p.lastRestockSupplier].filter(Boolean).join(" · ")
                  : "—",
              },
              {
                id: "stocktake",
                label: t("inventory.products.lastStocktake"),
                value: p.lastStocktakeDate ? `${day(p.lastStocktakeDate)} · ${signed(p.lastStocktakeVariance)}` : "—",
              },
              {
                id: "sale",
                label: t("inventory.products.lastSale"),
                value: p.lastSaleDate ? [day(p.lastSaleDate), p.lastSaleNo].filter(Boolean).join(" · ") : "—",
              },
            ]}
          />
        </SimpleGrid>
      </Box>
    </DetailPage.Panel>
  );
}

// Two tiles a row, four once the panel is wide enough for every value to
// stay on one line (a wide desktop); the kit's auto-fit grid put four 9rem
// tiles in a 620 px panel at 1200 px and cut their values.
const tileColumns = {
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  "@container (min-width: 56rem)": { gridTemplateColumns: "repeat(4, minmax(0, 1fr))" },
};

// One fact list a row, two side by side once the panel is wide.
const factColumns = {
  gridTemplateColumns: "minmax(0, 1fr)",
  "@container (min-width: 48rem)": { gridTemplateColumns: "repeat(2, minmax(0, 1fr))" },
};

// The label keeps at least 7rem and the value wraps in what is left. The
// kit's "auto" value column let a long value (the last cost per unit) take
// the whole row, leaving its label one letter wide.
const factRows = { "& dl > div": { gridTemplateColumns: "minmax(7rem, 1fr) minmax(0, max-content)" } };

// TileValue prints a tile's figure and its unit so they wrap instead of being
// cut: the figure stays whole (a money value keeps "Rp" and the number
// together), the unit moves under it when the tile is narrow. Only a figure
// wider than the whole tile breaks inside, and still shows every digit.
function TileValue({ value, unit }: { value: string; unit?: string }) {
  return (
    <Box as="span" whiteSpace="normal" overflowWrap="anywhere" data-testid="tile-value">
      {value}
      {unit && (
        <>
          {" "}
          <Box as="span" textStyle="sm" fontWeight="normal" color="ink.muted" whiteSpace="nowrap">
            {unit}
          </Box>
        </>
      )}
    </Box>
  );
}

// The last cost per base unit, then per pack, one unit a line ("Rp 920 /
// tablet", "Rp 9.200 / strip", "Rp 92.000 / box"), the latest lot's exact pack
// cost where it has one.
function lastCostText(t: TFunction, p: Product): ReactNode {
  if (p.referenceCost <= 0n) return "—";
  const base = p.units.find((u) => u.isBase)?.name || p.unit;
  return costUnitsOf(p.units)
    .filter((u) => !u.isBase)
    .reduce(
      (out, u) => {
        const cost = costForUnit(p.referenceCost, p.referenceCostPack, p.referenceCostPackFactor, baseUnitsIn(u));
        return [...out, t("inventory.products.lastCostPerUnit", { cost: money(cost), unit: u.name })];
      },
      [t("inventory.products.lastCostPerUnit", { cost: money(p.referenceCost), unit: base })],
    )
    .map((line) => (
      <Box as="span" display="block" key={line}>
        {line}
      </Box>
    ));
}

// How the product's lots get their expiry on the receive screen.
function expiryDefaultText(t: TFunction, p: Product): string {
  if (p.expiryDefault === ExpiryDefault.MONTHS && p.expiryDefaultMonths > 0) {
    return t("inventory.products.expiryDefaultMonthsValue", { count: p.expiryDefaultMonths });
  }
  if (p.expiryDefault === ExpiryDefault.NONE) return t("inventory.products.expiryDefaultNone");
  return t("inventory.products.expiryDefaultManual");
}
