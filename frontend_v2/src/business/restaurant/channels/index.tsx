import type { PackOrderSection } from "../../../core/pack/types";
import { OrderChannelSection } from "./OrderChannelSection";

// Saluran penjualan's pack slots (card R9): the order page's channel card.
// Pengaturan > Saluran penjualan is registered with the other restaurant
// sections (checkout/index.tsx).
export const channelOrderSection: PackOrderSection = { id: "channel", render: (sale) => <OrderChannelSection sale={sale} /> };
