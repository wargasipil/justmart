import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { useAuth } from "../lib/auth";
import { glossaries } from "../lib/i18n";
import { useAppTitle, useBranding, useBusinessMode } from "../queries/settings";

// GlossaryBridge swaps the catalog noun by business mode (Produk -> Obat in a
// pharmacy) by overwriting the `glossary` bundle every `$t(glossary.*)` text
// nests. Same mechanism as the old frontend. Renders nothing.
export function GlossaryBridge() {
  const { user } = useAuth();
  const { isPharmacy } = useBusinessMode(!!user);
  const { i18n } = useTranslation();
  useEffect(() => {
    for (const [lng, g] of Object.entries(glossaries)) {
      i18n.addResourceBundle(lng, "translation", { glossary: isPharmacy ? g.pharmacy : g.retail }, true, true);
    }
  }, [isPharmacy, i18n]);
  return null;
}

// DocumentTitle keeps the browser tab's title and icon on the shop's brand:
// the store mark in retail, the pill in a pharmacy. Renders nothing.
export function DocumentTitle() {
  const title = useAppTitle();
  const { isPharmacy } = useBranding();
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link) link.href = isPharmacy ? "/favicon-pharmacy.svg" : "/favicon.svg";
  }, [isPharmacy]);
  return null;
}
