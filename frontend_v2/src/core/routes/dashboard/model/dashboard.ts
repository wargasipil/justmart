import { addDays, spanDays } from "../../../lib/metrics";

// The dashboards' logic, without React (design D8, kit example
// shop-dashboard): the period and the one before it, the change against it,
// the greeting for the hour, the "Needs action" / "For this shift" lines,
// the chart points and the recent activity. Days are local calendar days as
// "YYYY-MM-DD", both ends of a range included (the metrics' rule).

export type Period = "today" | "week" | "month" | "lastMonth" | "last90" | "year";
// PERIODS are the owner's and the admin's; a cashier's own performance (the
// old Kinerja saya) also looks back further: last month, 90 days, this year.
export const PERIODS: readonly Period[] = ["today", "week", "month"];
export const CASHIER_PERIODS: readonly Period[] = ["today", "week", "month", "lastMonth", "last90", "year"];

// readPeriod reads ?period= among the choices the role has (today when unknown).
export const readPeriod = (v: string | null, allowed: readonly Period[] = PERIODS): Period =>
  allowed.includes(v as Period) ? (v as Period) : "today";

// Grain is how a cashier's chart cuts the period: hours today, days up to a
// month, weeks over 90 days, months over the year.
export type Grain = "hour" | "day" | "week" | "month";
export const grainOf = (p: Period): Grain => (p === "today" ? "hour" : p === "last90" ? "week" : p === "year" ? "month" : "day");

export interface Range {
  from: string;
  to: string;
}

export interface Windows {
  now: Range;
  before: Range;
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

// windowsOf is a period and the one the tiles compare it with: today against
// the same weekday last week ("vs Senin lalu"), the last 7 days against the 7
// before them, this month so far against the same days of last month (cut to
// that month's end).
export function windowsOf(period: Period, today: string): Windows {
  if (period === "today") return { now: { from: today, to: today }, before: { from: addDays(today, -7), to: addDays(today, -7) } };
  if (period === "week") return { now: { from: addDays(today, -6), to: today }, before: { from: addDays(today, -13), to: addDays(today, -7) } };
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const pad = (n: number) => String(n).padStart(2, "0");
  const prevFirst = `${py}-${pad(pm)}-01`;
  // The cashier's longer looks: last month whole (against the month before),
  // the last 90 days (against the 90 before), this year so far (against the
  // same days of last year).
  if (period === "lastMonth") {
    const ppy = pm === 1 ? py - 1 : py;
    const ppm = pm === 1 ? 12 : pm - 1;
    return {
      now: { from: prevFirst, to: `${py}-${pad(pm)}-${pad(daysInMonth(py, pm))}` },
      before: { from: `${ppy}-${pad(ppm)}-01`, to: `${ppy}-${pad(ppm)}-${pad(daysInMonth(ppy, ppm))}` },
    };
  }
  if (period === "last90") return { now: { from: addDays(today, -89), to: today }, before: { from: addDays(today, -179), to: addDays(today, -90) } };
  if (period === "year") {
    return {
      now: { from: `${y}-01-01`, to: today },
      before: { from: `${y - 1}-01-01`, to: `${y - 1}-${pad(m)}-${pad(Math.min(d, daysInMonth(y - 1, m)))}` },
    };
  }
  return {
    now: { from: `${y}-${pad(m)}-01`, to: today },
    before: { from: prevFirst, to: `${py}-${pad(pm)}-${pad(Math.min(d, daysInMonth(py, pm)))}` },
  };
}

export interface Change {
  // whole percent, no sign
  percent: number;
  trend: "up" | "down" | "flat";
}

// changeOf compares a figure with the period before: +12% = {12, up}. Nothing
// to compare with (zero or less before) or under half a percent is flat.
export function changeOf(now: number, before: number): Change {
  if (!Number.isFinite(before) || before <= 0) return { percent: 0, trend: "flat" };
  const percent = Math.round(((now - before) / before) * 100);
  if (percent === 0) return { percent: 0, trend: "flat" };
  return { percent: Math.abs(percent), trend: percent > 0 ? "up" : "down" };
}

export const marginOf = (profit: number, revenue: number) => (revenue > 0 ? Math.round((profit / revenue) * 100) : 0);

// averageOf is the average per item rounded to hundreds (Rp 92.500).
export const averageOf = (total: number, count: number) => (count > 0 ? Math.round(total / count / 100) * 100 : 0);

export type Greeting = "morning" | "midday" | "afternoon" | "evening";

// greetingOf splits the day the Indonesian way: pagi until 11, siang until
// 15, sore until 18, then malam.
export function greetingOf(hour: number): Greeting {
  if (hour < 11) return "morning";
  if (hour < 15) return "midday";
  if (hour < 18) return "afternoon";
  return "evening";
}

// ── Needs action ──────────────────────────────────────────────────────────

export type Tone = "urgent" | "soon" | "info";
export type TodoValue = { count: number } | { money: number };

export interface Todo {
  id: string;
  tone: Tone;
  value: TodoValue;
  href: string;
}

const toneOrder: Record<Tone, number> = { urgent: 0, soon: 1, info: 2 };

// sortTodos: red first, then amber, then indigo, keeping the order within a tone.
export const sortTodos = (todos: readonly Todo[]): Todo[] => [...todos].sort((a, b) => toneOrder[a.tone] - toneOrder[b.tone]);

export interface OwnerCounts {
  expired?: number;
  expiringMonth?: number;
  overdueBills?: number;
  overdueReceivables?: number;
  lowStock?: number;
  poWaiting?: number;
  activeRx?: number;
}

// ownerTodos are the owner's and admin's "Perlu tindakan": only what has
// something to do (a zero or an unread figure is left out), red first, each
// line a link to the page where it is handled. Active prescriptions only in
// a pharmacy.
export function ownerTodos(c: OwnerCounts, pharmacy: boolean): Todo[] {
  const out: Todo[] = [];
  const add = (id: string, tone: Tone, n: number | undefined, href: string, money = false) => {
    if (n && n > 0) out.push({ id, tone, value: money ? { money: n } : { count: n }, href });
  };
  add("expired", "urgent", c.expired, "/inventory/batches");
  add("overdueBills", "urgent", c.overdueBills, "/purchasing?q=action", true);
  add("overdueReceivables", "urgent", c.overdueReceivables, "/orders?q=unpaid&p=all", true);
  add("expiring", "soon", c.expiringMonth, "/inventory/batches");
  add("lowStock", "soon", c.lowStock, "/notifications");
  add("poWaiting", "soon", c.poWaiting, "/purchasing?q=sent");
  if (pharmacy) add("activeRx", "info", c.activeRx, "/prescriptions");
  return sortTodos(out);
}

export interface ShiftCounts {
  rxWaiting?: number;
  myUnpaid?: number;
}

// shiftTodos are a cashier's "Untuk shift ini": prescriptions waiting to be
// filled (pharmacy) and their own credit sales still owed.
export function shiftTodos(c: ShiftCounts, pharmacy: boolean): Todo[] {
  const out: Todo[] = [];
  if (pharmacy && c.rxWaiting) out.push({ id: "rxWaiting", tone: "soon", value: { count: c.rxWaiting }, href: "/prescriptions" });
  if (c.myUnpaid) out.push({ id: "myUnpaid", tone: "info", value: { count: c.myUnpaid }, href: "/orders?q=unpaid&p=all" });
  return sortTodos(out);
}

export interface BillLike {
  outstanding: bigint | number;
  dueAt: string;
}

// overdueBills sums what the shop still owes on orders whose due date has
// passed (the due date itself is not yet late).
export function overdueBills(orders: readonly BillLike[], today: string): { count: number; amount: number } {
  let count = 0;
  let amount = 0;
  for (const o of orders) {
    const owed = Number(o.outstanding);
    if (owed > 0 && o.dueAt && o.dueAt.slice(0, 10) < today) {
      count++;
      amount += owed;
    }
  }
  return { count, amount };
}

// ── charts ────────────────────────────────────────────────────────────────

export interface Point {
  label: string;
  value: number;
  compare?: number;
}

const weekdayOf = (day: string, lang: string) =>
  new Date(`${day}T00:00:00`).toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { weekday: "short" }).replace(/\.$/, "");

// weekPoints are the last 7 days (today last) with the 7 before them as the
// dashed line: `byDay` holds the 14 days' figures by day.
export function weekPoints(today: string, byDay: Readonly<Record<string, number>>, lang: string): Point[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6);
    return { label: weekdayOf(day, lang), value: byDay[day] ?? 0, compare: byDay[addDays(day, -7)] ?? 0 };
  });
}

// dayPoints are a range's days oldest first: a weekday name for 7 days or
// fewer, the day of the month for longer.
export function dayPoints(range: Range, byDay: Readonly<Record<string, number>>, lang: string): Point[] {
  const n = spanDays(range.from, range.to);
  return Array.from({ length: n }, (_, i) => {
    const day = addDays(range.from, i);
    return { label: n <= 7 ? weekdayOf(day, lang) : String(Number(day.slice(8))), value: byDay[day] ?? 0 };
  });
}

// seriesPoints are a cashier's chart over a longer period, from the server's
// buckets in order (GetMyPerformance zero-fills them): a week by its ISO
// number ("Mg 50" / "W50"), a month by its short name ("Des").
export function seriesPoints(series: readonly { key: string; value: number }[], grain: Grain, lang: string, weekWord: string): Point[] {
  return series.map(({ key, value }) => {
    if (grain === "month") {
      const [yy, mm] = key.split("-").map(Number) as [number, number];
      const label = new Date(yy, mm - 1, 1).toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { month: "short" }).replace(/\.$/, "");
      return { label, value };
    }
    if (grain === "week") return { label: `${weekWord}${Number(key.split("-W")[1] ?? 0)}`, value };
    return { label: String(Number(key.slice(8))), value };
  });
}

// hourPoints are today's hours for the cashier: from the first hour with a

// sale (08 at the latest) to the current hour, each with the same hour a
// week ago as the dashed line. Keys are "YYYY-MM-DDTHH".
export function hourPoints(
  today: Readonly<Record<string, number>>,
  lastWeek: Readonly<Record<string, number>>,
  nowHour: number,
): Point[] {
  const hourOf = (k: string) => Number(k.slice(11, 13));
  const busy = [...Object.entries(today), ...Object.entries(lastWeek)].filter(([, v]) => v > 0).map(([k]) => hourOf(k));
  const first = Math.min(8, ...busy);
  const last = Math.max(nowHour, first);
  const at = (rec: Readonly<Record<string, number>>, h: number) =>
    Object.entries(rec).find(([k]) => hourOf(k) === h)?.[1] ?? 0;
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const h = first + i;
    return { label: String(h).padStart(2, "0"), value: at(today, h), compare: at(lastWeek, h) };
  });
}

// ── recent activity ───────────────────────────────────────────────────────

export type ActivityKind = "sold" | "received" | "counted";

export interface Activity {
  id: string;
  kind: ActivityKind;
  who: string;
  what: string;
  // unix seconds
  at: number;
  href: string;
}

// recentActivity is the newest few things people did (sales, deliveries
// received, stocktakes finished), newest first.
export const recentActivity = (items: readonly Activity[], n = 5): Activity[] =>
  [...items].filter((a) => a.at > 0).sort((a, b) => b.at - a.at).slice(0, n);

// timeText is an activity's time: "19:20" today, "14 Des" before.
export function timeText(at: number, today: string, lang: string): string {
  const d = new Date(at * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  if (day === today) return `${p(d.getHours())}:${p(d.getMinutes())}`;
  return d.toLocaleDateString(lang === "en" ? "en-US" : "id-ID", { day: "numeric", month: "short" });
}

// ── short money ───────────────────────────────────────────────────────────

// compactParts splits money into a short number and its scale for the phone
// tiles and the lists: 4.812.000 -> {"4,81", million}, 936.000 -> {"936",
// thousand}; three digits at most, trailing zeros dropped.
export function compactParts(n: number, lang: string): { n: string; scale: "million" | "thousand" | "none" } {
  const abs = Math.abs(n);
  const [div, scale] = abs >= 1e6 ? [1e6, "million" as const] : abs >= 1e3 ? [1e3, "thousand" as const] : [1, "none" as const];
  const v = n / div;
  const digits = scale === "none" ? 0 : Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  const text = Number(v.toFixed(digits)).toLocaleString(lang === "en" ? "en-US" : "id-ID", { maximumFractionDigits: digits });
  return { n: text, scale };
}
