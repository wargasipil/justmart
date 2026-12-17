import { formatMoney, formatShortDate, fromIsoDate, todayOf, type Lang, type Ymd } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { appLang } from "../../lib/i18n";

// How the supplier pages word money, days and due dates. Money is whole rupiah
// in int64 (bigint) on the wire.

export const PAGE_SIZE = 40;

export function useLang(): Lang {
  const { i18n } = useTranslation();
  return appLang(i18n.language);
}

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

// unixDay is the local day of a unix-seconds time; 0 = none.
export function unixDay(sec: bigint | number): Ymd | null {
  const n = Number(sec);
  if (!n) return null;
  const d = new Date(n * 1000);
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
}

export const isoDay = (iso: string): Ymd | null => (iso ? fromIsoDate(iso) : null);

export const dayText = (d: Ymd | null, lang: Lang) => (d ? formatShortDate(d, lang) : "—");

const dayNo = (d: Ymd) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;

// A bill (a PO with something left to pay) is late once its due day
// (jatuh tempo, PurchaseOrder.due_at) has passed, and "soon" within a week.
export const SOON_DAYS = 7;
export type DueState = "late" | "soon" | "ok" | "none";

export function dueOf(dueIso: string, today: Ymd = todayOf()): { state: DueState; days: number; day: Ymd | null } {
  const day = isoDay(dueIso);
  if (!day) return { state: "none", days: 0, day: null };
  const diff = dayNo(day) - dayNo(today);
  if (diff < 0) return { state: "late", days: -diff, day };
  if (diff <= SOON_DAYS) return { state: "soon", days: diff, day };
  return { state: "ok", days: diff, day };
}

export const dueColor = (s: DueState) => (s === "late" ? "red.fg" : s === "soon" ? "orange.fg" : "ink");

// initialsOf is the logo's text: the first letters of the first two words.
export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}
