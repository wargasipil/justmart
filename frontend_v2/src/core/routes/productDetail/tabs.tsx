import type { DetailTabTree, WarningItem } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import {
  ArrowLeftRightIcon,
  BarcodeIcon,
  BoxesIcon,
  FactoryIcon,
  ImageIcon,
  LayersIcon,
  LayoutGridIcon,
  PercentIcon,
  ReceiptTextIcon,
  TagIcon,
  TagsIcon,
  TruckIcon,
} from "lucide-react";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

export interface ExpiryCounts {
  lots: number;
  urgent: number;
  soon: number;
}

// The page's tabs, grouped, the summary first (kit guidelines "Detail pages").
// Every tab the old page had is here for every role (they are reads); only the
// approved-makers list is left out for a role that cannot manage the catalog,
// as in the old page (all its controls are writes).
export function tabsFor(t: TFunction, p: Product, canManage: boolean, expiry: ExpiryCounts | undefined): DetailTabTree {
  const tx = (k: string) => t(`v2.productDetail.tab.${k}`);
  return [
    { value: "summary", label: tx("summary"), icon: <LayoutGridIcon /> },
    {
      label: tx("prices"),
      tabs: [
        { value: "units", label: tx("units"), icon: <TagIcon />, count: p.units.filter((u) => u.active).length },
        { value: "tiers", label: t("priceTiers.section"), icon: <LayersIcon />, count: p.priceTiers.length },
        { value: "discounts", label: t("productDiscounts.section"), icon: <PercentIcon /> },
      ],
    },
    {
      label: tx("stock"),
      tabs: [
        {
          value: "batches",
          label: t("inventory.batches.title"),
          icon: <BoxesIcon />,
          count: expiry?.lots,
          needsAction: !!expiry && expiry.urgent + expiry.soon > 0,
        },
        { value: "movements", label: t("inventory.movements.title"), icon: <ArrowLeftRightIcon /> },
      ],
    },
    {
      label: tx("history"),
      tabs: [
        { value: "selling-price", label: tx("sellingPrice"), icon: <ReceiptTextIcon /> },
        { value: "tier-price", label: tx("tierPrice"), icon: <TagsIcon /> },
        { value: "restock-price", label: tx("restockPrice"), icon: <TruckIcon /> },
      ],
    },
    {
      label: tx("other"),
      tabs: [
        ...(canManage
          ? [{ value: "makers", label: t("inventory.products.manufacturers"), icon: <FactoryIcon />, count: p.manufacturerIds.length }]
          : []),
        { value: "picture", label: t("inventory.products.imageSection"), icon: <ImageIcon /> },
        { value: "label", label: tx("label"), icon: <BarcodeIcon /> },
      ],
    },
  ];
}

// warningsOf: lots that are expired or expire within a month (red) and
// within three months (amber), each linked to the Batches tab.
export function warningsOf(t: TFunction, expiry: ExpiryCounts | undefined): WarningItem[] {
  if (!expiry) return [];
  const link = { linkLabel: t("v2.productDetail.warn.seeBatches"), tab: "batches" };
  const out: WarningItem[] = [];
  if (expiry.urgent > 0) {
    out.push({ id: "urgent", severity: "urgent", text: t("v2.productDetail.warn.urgent", { count: expiry.urgent }), ...link });
  }
  if (expiry.soon > 0) {
    out.push({ id: "soon", severity: "soon", text: t("v2.productDetail.warn.soon", { count: expiry.soon }), ...link });
  }
  return out;
}
