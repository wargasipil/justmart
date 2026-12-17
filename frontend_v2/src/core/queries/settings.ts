import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { BussinessType } from "@gen/settings_iface/v1/settings_pb";

import { settingsClient } from "../lib/clients";
import { usePack } from "../pack/active";

export const settingsKeys = {
  all: ["settings"] as const,
  businessMode: ["settings", "businessMode"] as const,
  branding: ["settings", "branding"] as const,
};

// Branding = business type + the owner's app title, from the PUBLIC GetBranding
// RPC so the sign-in page is branded before anyone signs in. The last answer is
// kept in localStorage (same key as the old frontend) so a repeat visitor sees
// the right name at once.
const BRANDING_CACHE_KEY = "justmart_branding";
type Branding = { businessType: number; appTitle: string };

function readBrandingCache(): Branding | undefined {
  try {
    const p = JSON.parse(localStorage.getItem(BRANDING_CACHE_KEY) ?? "null") as Partial<Branding> | null;
    if (typeof p?.businessType === "number" && typeof p.appTitle === "string") {
      return { businessType: p.businessType, appTitle: p.appTitle };
    }
  } catch {
    // a broken cache only costs the placeholder
  }
  return undefined;
}

export function useBranding() {
  const q = useQuery({
    queryKey: settingsKeys.branding,
    queryFn: async (): Promise<Branding> => {
      const res = await settingsClient.getBranding({});
      return { businessType: res.businessType, appTitle: res.appTitle };
    },
    staleTime: 5 * 60_000,
    placeholderData: readBrandingCache,
    // A failure only means the default brand: no toast on the sign-in page.
    meta: { silentError: true },
  });
  useEffect(() => {
    if (!q.data) return;
    try {
      localStorage.setItem(BRANDING_CACHE_KEY, JSON.stringify(q.data));
    } catch {
      // private mode: no cache, no harm
    }
  }, [q.data]);
  // The type only tells PackGuard when the server's type changed under an
  // open page; screens ask the active pack (core/pack), never the type.
  return { businessType: q.data?.businessType ?? BussinessType.UNSPECIFIED, appTitle: q.data?.appTitle ?? "", fetched: !q.isPlaceholderData && !!q.data };
}

// The shop's business settings for signed-in users (every role may read
// them): the app title and the prescription gate. The type itself decides the
// pack (core/pack), not anything here.
export function useBusinessMode(enabled = true) {
  const q = useQuery({
    queryKey: settingsKeys.businessMode,
    queryFn: () => settingsClient.getBussinessSettings({}),
    staleTime: 5 * 60_000,
    enabled,
    meta: { silentError: true },
  });
  return {
    query: q,
    appTitle: q.data?.appTitle ?? "",
    // "Wajib scan resep" (Pengaturan ▸ Umum): the cashier's prescription gate.
    // On until the server says otherwise, as before the switch existed.
    requirePrescription: q.data?.requirePrescription ?? true,
  };
}

// useAppTitle is the one place the brand name is decided: the owner's title,
// else the pack's own name ("Apotek" in a pharmacy, "Justmart" in a shop).
export function useAppTitle() {
  const { appTitle } = useBranding();
  const { brand } = usePack();
  const { t } = useTranslation();
  return appTitle || t(brand.nameKey);
}
