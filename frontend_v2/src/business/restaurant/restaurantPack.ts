import en from "@locales/en.json";
import id from "@locales/id.json";

import type { Pack } from "../../core/pack/types";
import { settingsSections } from "./checkout";
import { channelOrderSection } from "./channels";
import { bellProviders, orderDetailSections, orderListLinks } from "./kitchen";
import { OptionsDialog } from "./options/OptionsDialog";
import { orderList } from "./reports/orders";
import { brand, features, menuLayout, pages, roles } from "./menu";
import { routes, workRoutes } from "./routes";
import textsEn from "./texts.en.json";
import textsId from "./texts.id.json";

// The restaurant pack (rumah makan, kedai kopi): core plus Menu and Bahan
// baku (product kinds ITEM / INGREDIENT), the Pelayan and Dapur roles and the
// utensils brand. Loaded only in a shop whose config.yaml says
// business.type: restaurant. Card R1 is its skeleton; recipes, options,
// tables, the kitchen and the rest follow card by card (build order in the
// skill reference restaurant-pack.md).
const restaurantPack: Pack = {
  type: "restaurant",
  pages,
  routes,
  workRoutes,
  menuLayout,
  // The pack's own texts live under pack.restaurant.* (core never reads them).
  // Plus what Pengguna says each restaurant role does (core's roleText has the
  // shop roles only).
  locales: {
    en: {
      pack: { restaurant: textsEn },
      v2: {
        users: { roleText: { waiter: "takes orders at the tables, never takes money", kitchen: "the kitchen screen only" } },
        pos: { today: "Today {{total}} · {{n}} orders" },
      },
    },
    id: {
      pack: { restaurant: textsId },
      v2: {
        users: { roleText: { waiter: "catat pesanan di meja, tidak menerima uang", kitchen: "hanya layar dapur" } },
        // A restaurant counts orders (pesanan), not transactions.
        pos: { today: "Hari ini {{total}} · {{n}} pesanan" },
      },
    },
  },
  // The catalog is "Menu"; the pack's own nouns (Bahan baku, Pesanan) sit
  // beside core's.
  glossary: {
    en: {
      ...en.glossary,
      product: "menu item",
      products: "menu items",
      productCap: "Menu item",
      productsCap: "Menu",
      ingredient: "ingredient",
      ingredientCap: "Ingredient",
      order: "order",
      orderCap: "Order",
    },
    id: {
      ...id.glossary,
      product: "menu",
      products: "menu",
      productCap: "Menu",
      productsCap: "Menu",
      ingredient: "bahan baku",
      ingredientCap: "Bahan baku",
      order: "pesanan",
      orderCap: "Pesanan",
    },
  },
  roles,
  brand,
  features,
  settingsSections,
  // The Kasir asks for a dish's options before adding it (card R6).
  posOptionsDialog: OptionsDialog,
  // Card R8: the kitchen's Siap orders on the bell, the order page's kitchen
  // tickets (Di dapur / Siap / Diantar, Cetak ulang).
  bellProviders,
  // Card R9: an ojol order's channel, commission and wallet.
  orderDetailSections: [...orderDetailSections, channelOrderSection],
  orderListLinks,
  // Card R10: Pesanan's Jenis / Pelayan / Bayar columns, Belum bayar and the
  // order-type chips.
  orderList,
};

export default restaurantPack;
