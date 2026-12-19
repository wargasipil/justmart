import { BikeIcon, HandCoinsIcon, LayoutGridIcon } from "lucide-react";

import type { PackSettingsSection } from "../../../core/pack/types";
import { kitchenSettingsSection } from "../kitchen";
import { ChannelsSection } from "../channels/ChannelsSection";
import { TablesSection } from "../tables/TablesSection";
import { CheckoutSection } from "./CheckoutSection";

// The restaurant's Pengaturan sections (card R3: Servis & pembayaran; Meja &
// area, Dapur & printer and Saluran penjualan came with their cards).
export const settingsSections: readonly PackSettingsSection[] = [
  { id: "checkout", group: "shop", labelKey: "pack.restaurant.checkout.title", icon: <HandCoinsIcon />, render: () => <CheckoutSection /> },
  // Card R7: Meja & area (areas, tables, "Meja lama terbuka").
  { id: "tables", group: "shop", labelKey: "pack.restaurant.tables.setup.title", icon: <LayoutGridIcon />, render: () => <TablesSection /> },
  // Card R8: Dapur & printer (stations, routing by category, ticket printers,
  // the kitchen screen's colours).
  kitchenSettingsSection,
  // Card R9: Saluran penjualan (GoFood, GrabFood, ShopeeFood typed in by hand).
  { id: "channels", group: "shop", labelKey: "pack.restaurant.channels.setup.title", icon: <BikeIcon />, render: () => <ChannelsSection /> },
];
