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
      <SummaryTiles.Root mb="4">
        <SummaryTiles.Tile
          label={t("inventory.products.summary.ready")}
          value={count(p.readyStock)}
          unit={baseUnit}
          context={tx("tile.worth", { value: money(p.stockValuation) })}
        />
        <SummaryTiles.Tile
          label={t("inventory.products.summary.onOrder")}
          value={count(p.onOrderStock)}
          unit={baseUnit}
          context={p.onOrderStock > 0n ? tx("tile.worth", { value: money(p.onOrderValuation) }) : tx("tile.nothingOnOrder")}
        />
        <SummaryTiles.Tile
          label={tx("tile.price")}
          value={money(sell)}
          unit={`/ ${baseUnit}`}
          context={margin ? tx("tile.priceContext", { cost: money(p.referenceCost), margin }) : tx("tile.noCost")}
        />
        <SummaryTiles.Tile
          label={tx("tile.expiry")}
          value={
            !nearest ? (
              "—"
            ) : noExpiry ? (
              // A narrow tile (the products list's side panel) wraps this text instead of cutting it.
              <Box as="span" whiteSpace="normal">
                {t("inventory.batches.noExpiry")}
              </Box>
            ) : (
              day(nearest.expiryDate)
            )
          }
          context={
            nearest
              ? tx("tile.expiryContext", { qty: count(nearest.currentQuantity), unit: baseUnit, batch: nearest.batchNumber || "—" })
              : tx("tile.noStock")
          }
          tone={level === "urgent" ? "danger" : level === "soon" ? "warning" : "neutral"}
        />
      </SummaryTiles.Root>
      <SimpleGrid columns={{ base: 1, lg: 2 }} gap="3">
        <FactList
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
    </DetailPage.Panel>
  );
}

// The last cost per base unit, then per pack ("Rp 9.200 / strip · Rp 92.000 /
// box"), the latest lot's exact pack cost where it has one.
function lastCostText(t: TFunction, p: Product): string {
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
    .join(" · ");
}

// How the product's lots get their expiry on the receive screen.
function expiryDefaultText(t: TFunction, p: Product): string {
  if (p.expiryDefault === ExpiryDefault.MONTHS && p.expiryDefaultMonths > 0) {
    return t("inventory.products.expiryDefaultMonthsValue", { count: p.expiryDefaultMonths });
  }
  if (p.expiryDefault === ExpiryDefault.NONE) return t("inventory.products.expiryDefaultNone");
  return t("inventory.products.expiryDefaultManual");
}
