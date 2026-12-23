import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import en from "@locales/en.json";
import id from "@locales/id.json";

import v2en from "../locales/en.json";
import v2id from "../locales/id.json";

// Each screen folder may carry its own texts as routes/<screen>/texts.en.json
// and texts.id.json; they land under `v2.<screen>.*` (e.g. a key "title" in
// routes/categories/texts.id.json is t("v2.categories.title")). Keeps one
// screen's words next to its code and out of a shared file several screens
// would edit at once.
type Tree = Record<string, unknown>;
const screenTexts = import.meta.glob<Tree>("../routes/*/texts.*.json", { eager: true, import: "default" });

function screensFor(lang: "en" | "id"): Tree {
  const out: Tree = {};
  for (const [path, texts] of Object.entries(screenTexts)) {
    const m = /\/routes\/([^/]+)\/texts\.(en|id)\.json$/.exec(path);
    if (m && m[2] === lang) out[m[1]] = texts;
  }
  return out;
}

function withScreens(base: Tree, lang: "en" | "id"): Tree {
  const v2 = (base.v2 as Tree | undefined) ?? {};
  return { ...base, v2: { ...v2, ...screensFor(lang) } };
}

// The typed errors' texts (docs/errors.md) live in this app's locales under
// serverErrors.<group>, next to the shared locales' serverErrors.* token texts:
// merged per group, so neither side replaces the other's keys.
function withServerErrors(shared: Tree, own: Tree): Tree {
  const a = (shared.serverErrors as Record<string, Tree> | undefined) ?? {};
  const b = (own.serverErrors as Record<string, Tree> | undefined) ?? {};
  const out: Record<string, Tree> = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = { ...(a[k] ?? {}), ...v };
  return out;
}

// The translations are the old frontend's locales/ (shared, not copied), with
// a small `v2.*` layer on top for texts only the new look has. Kit parts carry
// their own texts; SanProvider gets the same language (see app/Providers).
//
// Same detector settings as the old frontend, so the language a user picked
// there is the one they get here.
void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: { ...en, ...withScreens(v2en, "en"), serverErrors: withServerErrors(en, v2en) } },
      id: { translation: { ...id, ...withScreens(v2id, "id"), serverErrors: withServerErrors(id, v2id) } },
    },
    fallbackLng: "id",
    supportedLngs: ["en", "id"],
    nonExplicitSupportedLngs: true,
    interpolation: { escapeValue: false },
    detection: {
      order: ["localStorage", "navigator"],
      lookupLocalStorage: "justmart_lang",
      caches: ["localStorage"],
    },
    // GlossaryBridge overwrites the `glossary` bundle when the business mode
    // is known; this re-renders every `$t(glossary.*)` text when it does.
    react: { bindI18nStore: "added" },
  });

export const glossaries = {
  en: { retail: en.glossary, pharmacy: en.glossaryPharmacy },
  id: { retail: id.glossary, pharmacy: id.glossaryPharmacy },
} as const;

export type AppLang = "en" | "id";

// appLang maps whatever the detector settled on ("id-ID", "en-US") to one of
// the two languages the app and the kit know.
export function appLang(lng: string | undefined): AppLang {
  return lng?.toLowerCase().startsWith("en") ? "en" : "id";
}

export default i18n;
