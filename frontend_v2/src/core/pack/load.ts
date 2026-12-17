import i18n from "../lib/i18n";
import { settingsClient } from "../lib/clients";
import { setActivePack, typeOfCode } from "./active";
import type { BusinessType, Pack, PackLoaders } from "./types";

const BRANDING_CACHE_KEY = "justmart_branding";

// serverType asks the server which business type it runs (the PUBLIC
// GetBranding, so it works before sign-in). When the server cannot answer
// (a restore in progress, the network) the type this browser saw last is
// used, else retail; PackGuard reloads once the server answers otherwise.
async function serverType(): Promise<BusinessType> {
  try {
    const res = await settingsClient.getBranding({});
    return typeOfCode(res.businessType);
  } catch {
    try {
      const cached = JSON.parse(localStorage.getItem(BRANDING_CACHE_KEY) ?? "null") as { businessType?: number } | null;
      return typeOfCode(cached?.businessType);
    } catch {
      return "retail";
    }
  }
}

// loadPack loads ONLY the pack the server runs, adds its texts and glossary to
// the translations, and makes it the active pack. Called once by the app root
// before the first render.
export async function loadPack(loaders: PackLoaders): Promise<Pack> {
  const type = await serverType();
  const load = loaders[type] ?? loaders.retail;
  if (!load) throw new Error(`no business pack for ${type}`);
  const pack = await load();
  for (const lng of ["en", "id"] as const) {
    i18n.addResourceBundle(lng, "translation", { ...pack.locales[lng], glossary: pack.glossary[lng] }, true, true);
  }
  setActivePack(pack);
  return pack;
}
