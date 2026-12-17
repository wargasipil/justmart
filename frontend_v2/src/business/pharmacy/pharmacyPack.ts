import en from "@locales/en.json";
import id from "@locales/id.json";

import type { Pack } from "../../core/pack/types";
import { brand, features, menuLayout, pages, roles } from "./menu";
import rxEn from "./prescriptions/texts.en.json";
import rxId from "./prescriptions/texts.id.json";
import { routes, workRoutes } from "./routes";

// The pharmacy pack (apotek): core plus Resep (prescriptions), the Apoteker
// role, "Obat" for the catalog and the pill brand. Loaded only in a shop whose
// config.yaml says business.type: pharmacy; a retail shop never downloads it.
const pharmacyPack: Pack = {
  type: "pharmacy",
  pages,
  routes,
  workRoutes,
  menuLayout,
  // The pack's own texts live under pack.pharmacy.* (core never reads them).
  locales: {
    en: { pack: { pharmacy: { prescriptions: rxEn } } },
    id: { pack: { pharmacy: { prescriptions: rxId } } },
  },
  glossary: { en: en.glossaryPharmacy, id: id.glossaryPharmacy },
  roles,
  brand,
  features,
};

export default pharmacyPack;
