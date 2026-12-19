import type { TFunction } from "i18next";
import { fromIsoDate, type Lang, todayOf, type Ymd, addDays } from "@wargasipil/san-ui-kit";

import { RestoActionKind, type RestoAction, type RestoFigures, RestoReportView } from "@gen/pos_iface/v1/resto_report_pb";

import { localWindow, type UnixWindow } from "../../../core/lib/period";
import { type Period, windowsOf } from "../../../core/routes/dashboard/model/dashboard";

// The restaurant reports' logic (card R10; mockups resto_dash_1, resto_ana_1),
// with no React: windows, food cost against its target, "Perlu tindakan",
// the order-type words, the Analitik tabs. Texts: pack.restaurant.reports.*.

export const RK = "pack.restaurant.reports.";

type T = TFunction;

// ── Periods ────────────────────────────────────────────────────────────────

const ymd = (iso: string): Ymd => fromIsoDate(iso)!;

// dashboardWindows: the dashboard's period and the one it is compared with
// (today vs the same weekday last week, 7 days vs the 7 before, the month so
// far vs the same days of last month), as [from, to) unix windows.
export function dashboardWindows(period: Period, today: string): { now: UnixWindow; before: UnixWindow } {
  const w = windowsOf(period, today);
  return {
    now: localWindow({ from: ymd(w.now.from), to: ymd(w.now.to) }),
    before: localWindow({ from: ymd(w.before.from), to: ymd(w.before.to) }),
  };
}

// The Analitik page's periods (the mockup's "30 hari").
export const ANA_PERIODS = ["today", "7d", "30d", "90d"] as const;
export type AnaPeriod = (typeof ANA_PERIODS)[number];
export const isAnaPeriod = (v: string | null): v is AnaPeriod => !!v && (ANA_PERIODS as readonly string[]).includes(v);

export function anaWindow(p: AnaPeriod, today: Ymd = todayOf()): UnixWindow {
  const back = p === "today" ? 0 : p === "7d" ? 6 : p === "30d" ? 29 : 89;
  return localWindow({ from: addDays(today, -back), to: today });
}

// ── Figures ────────────────────────────────────────────────────────────────

export const num = (v: bigint | number | undefined) => Number(v ?? 0);

// pct: basis points as a whole percent ("31%").
export const pct = (bp: number) => `${Math.round(bp / 100)}%`;

export type CostTone = "ok" | "over" | "none";

// costTone: a food cost above its target is amber (the mockups); no target
// or no sales = no judgement.
export function costTone(f: Pick<RestoFigures, "foodCostBp" | "targetBp" | "foodSales"> | undefined): CostTone {
  if (!f || f.targetBp <= 0 || f.foodSales <= 0n) return "none";
  return f.foodCostBp > f.targetBp ? "over" : "ok";
}

// turnover: orders closed on a table per table ("2,4x"), one decimal.
export function turnover(tableOrders: number, tables: number, lang: Lang): string {
  const v = tables > 0 ? Math.max(0, tableOrders) / tables : 0;
  return v.toLocaleString(lang === "en" ? "en-US" : "id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

// average: sales per order, rounded to hundreds.
export const average = (sales: number, orders: number) => (orders > 0 ? Math.round(sales / orders / 100) * 100 : 0);

// ── Order types ────────────────────────────────────────────────────────────

// typeLabel: a row of "Per jenis pesanan" (DINE_IN / TAKEAWAY / OJOL / OTHER,
// "channel:<id>" = that ojol channel by its name).
export function typeLabel(key: string, name: string, t: T): string {
  if (key.startsWith("channel:")) return name || t(`${RK}types.OJOL`);
  return t(`${RK}types.${key}`);
}

// channelLabel: a row of "Per saluran ojol" ("" = the shop's own Kasir).
export const channelLabel = (key: string, name: string, t: T) => (key === "" ? t(`${RK}channels.kasir`) : name);

// ── Perlu tindakan ─────────────────────────────────────────────────────────

export type ActionTone = "urgent" | "soon" | "info";

export interface ActionLine {
  id: string;
  tone: ActionTone;
  text: string;
  link: string;
  href: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (unix: bigint) => {
  const d = new Date(Number(unix) * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// actionLines: what the dashboard asks the owner to do, in the server's order
// (urgent first), each with the page where it is done.
export function actionLines(actions: readonly RestoAction[], t: T): ActionLine[] {
  return actions.flatMap((a): ActionLine[] => {
    switch (a.kind) {
      case RestoActionKind.NEGATIVE_STOCK:
        return [
          {
            id: "negative",
            tone: "urgent",
            text:
              a.count > 1
                ? t(`${RK}todo.negativeMany`, { name: a.name, qty: num(a.qty), unit: a.unit, count: a.count })
                : t(`${RK}todo.negative`, { name: a.name, qty: num(a.qty), unit: a.unit }),
            link: t(`${RK}todo.ingredients`),
            href: "/ingredients",
          },
        ];
      case RestoActionKind.LOW_STOCK:
        return [{ id: "low", tone: "soon", text: t(`${RK}todo.low`, { count: a.count }), link: t(`${RK}todo.buy`), href: "/purchasing/new" }];
      case RestoActionKind.TABLE_LONG:
        return [
          {
            id: "table",
            tone: "soon",
            text: a.count > 1 ? t(`${RK}todo.tablesLong`, { name: a.name, min: a.minutes, count: a.count }) : t(`${RK}todo.tableLong`, { name: a.name, min: a.minutes }),
            link: t(`${RK}todo.see`),
            href: "/tables",
          },
        ];
      case RestoActionKind.KITCHEN:
        return [{ id: "kitchen", tone: "info", text: t(`${RK}todo.kitchen`, { count: a.count, min: a.minutes }), link: t(`${RK}todo.kitchenScreen`), href: "/kitchen" }];
      case RestoActionKind.DRAWER_OPEN:
        return [
          {
            id: "drawer",
            tone: "info",
            text: t(a.count > 1 ? `${RK}todo.drawers` : `${RK}todo.drawer`, { name: a.name, who: a.who, at: clock(a.atUnix), count: a.count }),
            link: t(`${RK}todo.shift`),
            href: "/shifts",
          },
        ];
      default:
        return [];
    }
  });
}

// ── Analitik tabs ──────────────────────────────────────────────────────────

export const TABS = ["menu", "category", "hour", "type", "channel", "waiter", "shift", "void"] as const;
export type Tab = (typeof TABS)[number];
export const isTab = (v: string | null): v is Tab => !!v && (TABS as readonly string[]).includes(v);

// viewOf: the server view a figures tab reads (shift and void read their own lists).
export function viewOf(tab: Tab): RestoReportView | null {
  switch (tab) {
    case "menu":
      return RestoReportView.MENU;
    case "category":
      return RestoReportView.CATEGORY;
    case "hour":
      return RestoReportView.HOUR;
    case "type":
      return RestoReportView.ORDER_TYPE;
    case "channel":
      return RestoReportView.CHANNEL;
    case "waiter":
      return RestoReportView.WAITER;
    default:
      return null;
  }
}

// hourLabel: "13" -> "13:00".
export const hourLabel = (key: string) => `${key}:00`;

// busiest: the hour with the most sales ("ramai jam 19"), -1 when none.
export function busiest(byHour: readonly (bigint | number)[]): number {
  let best = -1;
  let max = 0;
  byHour.forEach((v, h) => {
    if (num(v) > max) {
      max = num(v);
      best = h;
    }
  });
  return best;
}

// hourPoints: the chart's open hours (the first to the last hour with sales,
// at least 10:00-21:00 like the mockup), labelled by the hour.
export function hourSpan(byHour: readonly (bigint | number)[]): [number, number] {
  let lo = 10;
  let hi = 21;
  byHour.forEach((v, h) => {
    if (num(v) !== 0) {
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  });
  return [lo, hi];
}

// csvCell quotes a CSV cell when it has to.
const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function csvOf(header: readonly string[], rows: readonly (readonly (string | number)[])[]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
}
