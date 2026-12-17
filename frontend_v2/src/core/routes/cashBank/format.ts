import { formatMoney, formatShortDate, type Lang } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { appLang } from "../../lib/i18n";
import { ymdOfUnix } from "./time";

// How the money pages word money and days. Money is whole rupiah in int64
// (bigint) on the wire; the pages work in numbers (a shop's balances stay far
// below 2^53).

// K prefixes the screen's texts (routes/cashBank/texts.*.json).
export const K = "v2.cashBank.";

export const PAGE_SIZE = 40;

export function useLang(): Lang {
  const { i18n } = useTranslation();
  return appLang(i18n.language);
}

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

// signed is "+3.715.000" / "−2.340.000" without the currency (statement rows).
export const signed = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang, { sign: true, currency: "" });

// plain is a balance without the currency (the statement's Saldo column).
export const plain = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang, { currency: "" });

// unixDayText is "13 Des 2026" of a unix time; "—" for 0 (never).
export function unixDayText(sec: bigint | number, lang: Lang): string {
  const d = ymdOfUnix(sec);
  return d ? formatShortDate(d, lang) : "—";
}
