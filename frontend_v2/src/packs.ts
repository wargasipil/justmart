import type { PackLoaders } from "./core/pack/types";

// The business packs this build has, one lazy chunk each: a shop downloads
// ONLY the pack its server runs (config.yaml business.type). The app root is
// the one place that knows every pack; core never imports one.
export const packLoaders: PackLoaders = {
  pharmacy: () => import("./business/pharmacy/pharmacyPack").then((m) => m.default),
  retail: () => import("./business/retail/retailPack").then((m) => m.default),
  restaurant: () => import("./business/restaurant/restaurantPack").then((m) => m.default),
};
