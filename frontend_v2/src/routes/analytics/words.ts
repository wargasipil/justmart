import type { Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { useLang } from "../suppliers/format";

// The Analitik page's words. The page is built from the kit's Analytics
// example, whose parts ask for texts as "ana.view.daily"; here those keys read
// routes/analytics/texts.*.json, flat under v2.analytics ("view_daily": a dot
// would clash, the example has both "ana.grain" and "ana.grain.day").

export type AnaKey = string;

export interface Words {
  t(key: AnaKey, vars?: Record<string, unknown>): string;
  lang: Lang;
}

export const keyOf = (key: AnaKey) => `v2.analytics.${key.replace(/^ana\./, "").replaceAll(".", "_")}`;

export function wordsOf(t: TFunction, lang: Lang): Words {
  return { t: (key, vars) => t(keyOf(key), vars ?? {}) as string, lang };
}

export function useWords(): Words {
  const { t } = useTranslation();
  const lang = useLang();
  return wordsOf(t, lang);
}
