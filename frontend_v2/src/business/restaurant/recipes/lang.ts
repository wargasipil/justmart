import { useTranslation } from "react-i18next";

import type { Lang } from "./model";

export * from "./model";

// useLangOf: the app's language as the model's Lang.
export function useLangOf(): Lang {
  const { i18n } = useTranslation();
  return i18n.language?.toLowerCase().startsWith("en") ? "en" : "id";
}
