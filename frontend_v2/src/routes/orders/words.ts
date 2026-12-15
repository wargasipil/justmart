import { formatMoney, formatShortDate, type Lang } from "@wargasipil/san-ui-kit";

// How the order screens word their data. Texts live in texts.{id,en}.json
// under v2.orders.*.

export const K = "v2.orders.";
export const LIST = "/orders";

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

const pad = (n: number) => String(n).padStart(2, "0");

// moment: a unix time as its local day and clock ("14 Des 2026", "19:20").
export function moment(sec: bigint | number, lang: Lang): { date: string; time: string; dayMonth: string } {
  const n = Number(sec);
  if (!n) return { date: "—", time: "", dayMonth: "—" };
  const d = new Date(n * 1000);
  const ymd = { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() };
  const date = formatShortDate(ymd, lang);
  return { date, time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, dayMonth: date.replace(/\s\d{4}$/, "") };
}

// saleMoment: when a sale happened (completed, else started).
export const saleMoment = (s: { completedAt: bigint; createdAt: bigint }, lang: Lang) => moment(s.completedAt || s.createdAt, lang);
