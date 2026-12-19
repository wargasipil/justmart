import { HandCoinsIcon } from "lucide-react";

import type { PackSettingsSection } from "../../../core/pack/types";
import { CheckoutSection } from "./CheckoutSection";
import { LayoutGridIcon } from "lucide-react";
import { kitchenSettingsSection } from "../kitchen";
import { TablesSection } from "../tables/TablesSection";

// The restaurant's Pengaturan sections (card R3: Servis & pembayaran; Meja &
// area, Dapur & printer and Saluran penjualan came with their cards).
export const settingsSections: readonly PackSettingsSection[] = [
  { id: "checkout", group: "shop", labelKey: "pack.restaurant.checkout.title", icon: <HandCoinsIcon />, render: () => <CheckoutSection /> },
  // Card R7: Meja & area (areas, tables, "Meja lama terbuka").
  { id: "tables", group: "shop", labelKey: "pack.restaurant.tables.setup.title", icon: <LayoutGridIcon />, render: () => <TablesSection /> },
  // Card R8: Dapur & printer (stations, routing by category, ticket printers,
  // the kitchen screen's colours).
  kitchenSettingsSection,
];
