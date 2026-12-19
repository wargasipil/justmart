import { ChefHatIcon } from "lucide-react";

import type { PackBellProvider, PackOrderSection, PackSettingsSection, PackSlot } from "../../../core/pack/types";
import { KitchenSection } from "./KitchenSection";
import { OrderKitchenSection, useReadyNotes } from "./Ready";
import { VoidChip } from "./VoidChip";

// Dapur's pack slots (card R8): Pengaturan > Dapur & printer, the bell's
// Siap orders, the order page's kitchen card.
export const kitchenSettingsSection: PackSettingsSection = {
  id: "kitchen",
  group: "shop",
  labelKey: "pack.restaurant.kitchen.setup.title",
  icon: <ChefHatIcon />,
  render: () => <KitchenSection />,
};

export const bellProviders: readonly PackBellProvider[] = [{ id: "kitchen-ready", useNotes: useReadyNotes }];

export const orderDetailSections: readonly PackOrderSection[] = [{ id: "kitchen", render: (sale) => <OrderKitchenSection sale={sale} /> }];

export const orderListLinks: readonly PackSlot[] = [{ id: "voids", render: () => <VoidChip /> }];
