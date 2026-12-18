import { formatShortDate, fromIsoDate, type Lang } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { NO_EXPIRY_DAY } from "../../lib/expiry";
import { appLang } from "../../lib/i18n";

// How the transfer screens word numbers, days and times (shop-local).

export function useLang(): Lang {
  const { i18n } = useTranslation();
  return appLang(i18n.language);
}

export const num = (n: number | bigint, lang: Lang) => Number(n).toLocaleString(lang === "id" ? "id-ID" : "en-US");

// Goods that do not expire store 2099-12-31 on the server.
export const NO_EXPIRY = NO_EXPIRY_DAY;

export function expiryText(iso: string, lang: Lang, none: string): string {
  const day = iso.slice(0, 10);
  if (!day || day === NO_EXPIRY) return none;
  const ymd = fromIsoDate(day);
  return ymd ? formatShortDate(ymd, lang) : day;
}

export function unixDate(sec: bigint | number, lang: Lang): string {
  const n = Number(sec);
  if (!n) return "—";
  return new Date(n * 1000).toLocaleDateString(lang === "id" ? "id-ID" : "en-US", { day: "numeric", month: "short", year: "numeric" });
}

export function unixDateTime(sec: bigint | number, lang: Lang): string {
  const n = Number(sec);
  if (!n) return "—";
  return new Date(n * 1000).toLocaleString(lang === "id" ? "id-ID" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
