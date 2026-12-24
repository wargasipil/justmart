import en from "@locales/en.json";
import id from "@locales/id.json";

import type { Pack } from "../../core/pack/types";
import { brand, features, manual, menuLayout, pages, roles } from "./menu";
import rxEn from "./prescriptions/texts.en.json";
import rxId from "./prescriptions/texts.id.json";
import { routes, workRoutes } from "./routes";
import wordingEn from "./wording.en.json";
import wordingId from "./wording.id.json";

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
  // wording.*.json puts the pharmacy's own words over a few core texts that
  // are shop-neutral by default (receipt and refund examples, the customer
  // archive note ...); the bundle is deep-merged, so only those keys change.
  locales: {
    en: { ...wordingEn, pack: { pharmacy: { prescriptions: rxEn } } },
    id: { ...wordingId, pack: { pharmacy: { prescriptions: rxId } } },
  },
  glossary: { en: en.glossaryPharmacy, id: id.glossaryPharmacy },
  roles,
  brand,
  features,
  manual,
};

export default pharmacyPack;
