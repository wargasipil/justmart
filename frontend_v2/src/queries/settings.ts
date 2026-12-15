import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { BussinessType } from "@gen/settings_iface/v1/settings_pb";

import { settingsClient } from "../lib/clients";

export const settingsKeys = {
  all: ["settings"] as const,
  businessMode: ["settings", "businessMode"] as const,
  branding: ["settings", "branding"] as const,
};

// Branding = business mode + the owner's app title, from the PUBLIC GetBranding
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
  const mode = q.data?.businessType ?? BussinessType.UNSPECIFIED;
  return { mode, isPharmacy: mode === BussinessType.PHARMACY_SHOP, appTitle: q.data?.appTitle ?? "" };
}

// The shop's mode for signed-in users (every role may read it). UNSPECIFIED
// behaves as retail, so a fresh install is the finished retail product.
export function useBusinessMode(enabled = true) {
  const q = useQuery({
    queryKey: settingsKeys.businessMode,
    queryFn: () => settingsClient.getBussinessSettings({}),
    staleTime: 5 * 60_000,
    enabled,
    meta: { silentError: true },
  });
  const mode = q.data?.type ?? BussinessType.UNSPECIFIED;
  return {
    query: q,
    mode,
    isPharmacy: mode === BussinessType.PHARMACY_SHOP,
    appTitle: q.data?.appTitle ?? "",
    // "Wajib scan resep" (Pengaturan ▸ Umum): the cashier's prescription gate.
    // On until the server says otherwise, as before the switch existed.
    requirePrescription: q.data?.requirePrescription ?? true,
  };
}

// useAppTitle is the one place the brand name is decided: the owner's title,
// else "Apotek" in pharmacy mode, else "Justmart".
export function useAppTitle() {
  const { isPharmacy, appTitle } = useBranding();
  const { t } = useTranslation();
  return appTitle || (isPharmacy ? t("app.pharmacyName") : t("app.name"));
}
