import { formatMoney, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import { compactParts } from "./model/dashboard";

// How the dashboards write numbers: whole money ("Rp 4.812.000"), short money
// for the phone tiles and the lists ("Rp 4,81 jt") and counts.

export const K = "v2.dashboard.";

export const money = (n: number, lang: Lang) => formatMoney(n, lang);
export const count = (n: number, lang: Lang) => n.toLocaleString(lang === "en" ? "en-US" : "id-ID");

export function shortMoney(t: TFunction, n: number, lang: Lang): string {
  const { n: text, scale } = compactParts(n, lang);
  const num = scale === "million" ? t(`${K}million`, { n: text }) : scale === "thousand" ? t(`${K}thousand`, { n: text }) : text;
  return t(`${K}moneyShort`, { n: num });
}
