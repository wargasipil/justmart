import { HandCoinsIcon } from "lucide-react";

import type { PackSettingsSection } from "../../../core/pack/types";
import { CheckoutSection } from "./CheckoutSection";

// The restaurant's Pengaturan sections (card R3: Servis & pembayaran; Meja &
// area, Dapur & printer and Saluran penjualan come with their cards).
export const settingsSections: readonly PackSettingsSection[] = [
  { id: "checkout", group: "shop", labelKey: "pack.restaurant.checkout.title", icon: <HandCoinsIcon />, render: () => <CheckoutSection /> },
];
