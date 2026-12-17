import { formatMoney, formatRange, formatShortDate, fromIsoDate, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { appLang } from "../../lib/i18n";
import { type AgreementLike, daysLeft, periodOf, statusOf } from "./model";

// How the agreements pages word money, a period and a status.

export const K = "v2.priceAgreements.";

export function useLang(): Lang {
  const { i18n } = useTranslation();
  return appLang(i18n.language);
}

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

const day = (iso: string, lang: Lang) => {
  const d = fromIsoDate(iso);
  return d ? formatShortDate(d, lang) : iso;
};

// periodText is "1 Jan – 31 Des 2026", "1 Jan 2027 – tanpa batas",
// "s/d 31 Des 2026" or "Tanpa batas".
export function periodText(t: TFunction, a: Pick<AgreementLike, "validFrom" | "validUntil">, lang: Lang): string {
  const p = periodOf(a);
  switch (p.kind) {
    case "range": {
      const from = fromIsoDate(p.from);
      const until = fromIsoDate(p.until);
      return from && until ? formatRange(from, until, lang) : `${p.from} – ${p.until}`;
    }
    case "from":
      return t(`${K}period.from`, { from: day(p.from, lang) });
    case "until":
      return t(`${K}period.until`, { until: day(p.until, lang) });
    case "open":
      return t(`${K}period.open`);
  }
}

export function statusText(t: TFunction, a: Pick<AgreementLike, "validFrom" | "validUntil" | "active">, today: string): string {
  const s = statusOf(a, today);
  if (s !== "ending") return t(`${K}status.${s}`);
  const left = daysLeft(a, today) ?? 0;
  return left === 0 ? t(`${K}status.endingToday`) : t(`${K}status.ending`, { count: left });
}
