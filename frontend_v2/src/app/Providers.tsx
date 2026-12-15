import { useState, type ReactNode } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { SanProvider } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { AuthProvider } from "../lib/auth";
import { appLang } from "../lib/i18n";
import { createQueryClient } from "../lib/queryClient";
import { MaintenanceScreen } from "./Maintenance";

// Providers is the app's provider stack: react-query, the kit (theme, colour
// mode, its toaster and confirm host) and auth.
//
// Language has ONE owner, i18next (the old frontend's `justmart_lang` key), so
// the kit is driven by it: SanProvider gets the current language and reports
// the account menu's language switch back into i18next.
export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createQueryClient);
  const { i18n } = useTranslation();
  const lang = appLang(i18n.resolvedLanguage ?? i18n.language);

  return (
    <QueryClientProvider client={queryClient}>
      <SanProvider
        lang={lang}
        onLangChange={(next) => void i18n.changeLanguage(next)}
        colorModeStorageKey="justmart_color_mode"
      >
        <AuthProvider>{children}</AuthProvider>
        <MaintenanceScreen />
      </SanProvider>
    </QueryClientProvider>
  );
}
