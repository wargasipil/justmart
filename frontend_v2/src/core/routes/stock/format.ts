import { formatMoney, formatShortDate, fromIsoDate, type Lang } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { appLang } from "../../lib/i18n";

// How the stock pages word numbers, money and days. Quantities are base
// units (int), money whole rupiah (int64 = bigint on the wire).

export const PAGE_SIZE = 40;
export const PANEL_PAGE_SIZE = 10;

export function useLang(): Lang {
  const { i18n } = useTranslation();
  return appLang(i18n.language);
}

export const num = (n: number | bigint, lang: Lang) => Number(n).toLocaleString(lang === "id" ? "id-ID" : "en-US");

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

// isoText is a YYYY-MM-DD (or RFC3339) day as "14 Des 2026"; "—" when empty.
export function isoText(iso: string, lang: Lang): string {
  const d = iso ? fromIsoDate(iso.slice(0, 10)) : null;
  return d ? formatShortDate(d, lang) : "—";
}

const local = (unix: bigint | number) => new Date(Number(unix) * 1000);

export function unixDate(unix: bigint | number, lang: Lang): string {
  if (!Number(unix)) return "—";
  const d = local(unix);
  return formatShortDate({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }, lang);
}

// dayMonth is a date without its year: "14 Des".
export const dayMonth = (unix: bigint | number, lang: Lang) => unixDate(unix, lang).replace(/ \d{4}$/, "");

export function clock(unix: bigint | number): string {
  const d = local(unix);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
