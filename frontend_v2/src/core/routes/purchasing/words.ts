import { formatMoney, formatShortDate, fromIsoDate, type Lang } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { appLang } from "../../lib/i18n";
import { STATE_WORD, statusKey } from "./model/status";

// How the restock screens word their data. Texts live in texts.{id,en}.json
// under v2.purchasing.*; state names are Justmart's (purchasing.states.*).

export const K = "v2.purchasing.";
export const LIST = "/purchasing";

export function useLang(): Lang {
  const { i18n } = useTranslation();
  return appLang(i18n.language);
}

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

export const num = (v: number | bigint, lang: Lang) => new Intl.NumberFormat(lang === "en" ? "en-US" : "id-ID").format(Number(v));

// dayText: a YYYY-MM-DD as "12 Des 2026"; "" = "—".
export function dayText(iso: string, lang: Lang): string {
  const d = iso ? fromIsoDate(iso) : null;
  return d ? formatShortDate(d, lang) : "—";
}

// unixDay: a unix-seconds moment as its local day "12 Des 2026"; 0 = "—".
export function unixDay(sec: bigint | number, lang: Lang): string {
  const n = Number(sec);
  if (!n) return "—";
  const d = new Date(n * 1000);
  return formatShortDate({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }, lang);
}

// dayMonth: a unix moment as "12 Des" (the list's day under the number).
export function dayMonth(sec: bigint | number, lang: Lang): string {
  const n = Number(sec);
  if (!n) return "";
  return new Date(n * 1000).toLocaleDateString(lang === "en" ? "en-GB" : "id-ID", { day: "numeric", month: "short" });
}

export const statusText = (t: TFunction, o: Pick<PurchaseOrder, "status">) => t(STATE_WORD[statusKey(o.status)]);

// qtyText is an amount in base units shown in the line's unit when it divides
// evenly ("3 box"), else in the base unit ("250 tablet").
export function qtyText(base: number, unitName: string, factor: bigint | number, baseUnit: string, lang: Lang): string {
  const f = Number(factor) || 1;
  if (f > 1 && base % f === 0) return `${num(base / f, lang)} ${unitName}`;
  return `${num(base, lang)} ${f > 1 ? baseUnit : unitName || baseUnit}`.trim();
}

// receivedText: how much of an order came in, "50/90 box" when every line is
// in one unit, else "2/3 item".
export function receivedText(t: TFunction, o: PurchaseOrder, lang: Lang): string {
  const units = new Set(o.items.map((it) => `${it.unitName}|${it.unitFactor}`));
  if (units.size === 1 && o.items[0]) {
    const f = Number(o.items[0].unitFactor) || 1;
    const got = o.items.reduce((s, it) => s + Math.min(it.receivedQty, it.orderedQty - it.shortQty), 0);
    const all = o.items.reduce((s, it) => s + it.orderedQty - it.shortQty, 0);
    if (got % f === 0 && all % f === 0) return `${num(got / f, lang)}/${num(all / f, lang)} ${o.items[0].unitName}`;
  }
  const done = o.items.filter((it) => it.receivedQty >= it.orderedQty - it.shortQty).length;
  return t(`${K}itemsOf`, { got: done, n: o.items.length });
}
