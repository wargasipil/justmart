import en from "@locales/en.json";
import id from "@locales/id.json";

import type { Pack } from "../../core/pack/types";
import { brand, features, manual, menuLayout, pages, roles } from "./menu";
import { routes, workRoutes } from "./routes";

// The retail pack (toko): core as it is, "Produk" for the catalog and the
// store brand; no prescriptions and no Apoteker. Loaded only in a shop whose
// config.yaml says business.type: retail (the default).
const retailPack: Pack = {
  type: "retail",
  pages,
  routes,
  workRoutes,
  menuLayout,
  locales: { en: {}, id: {} },
  glossary: { en: en.glossary, id: id.glossary },
  roles,
  brand,
  features,
  manual,
};

export default retailPack;
