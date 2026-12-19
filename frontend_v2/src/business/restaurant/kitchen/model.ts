// The kitchen screen's rules (card R8, mockup resto_kitchen_1 R-D7b), pure so
// they are unit-tested (kitchen/model.test.ts, RESTO-100).
import { TicketKind, type KitchenTicket } from "@gen/pos_iface/v1/kitchen_pb";
import { OrderType } from "@gen/pos_iface/v1/sale_pb";

export const MK = "pack.restaurant.kitchen.";

// Age: indigo while new, amber past the "warn" minutes, red past the "late"
// minutes (Pengaturan > Dapur & printer, 5 / 15 by default).
export type Age = "new" | "warn" | "late";

export function ageOf(createdAt: bigint, nowSec: number, warn: number, late: number): Age {
  const mins = minutesSince(createdAt, nowSec);
  if (mins >= late) return "late";
  if (mins >= warn) return "warn";
  return "new";
}

export function minutesSince(at: bigint, nowSec: number): number {
  return Math.max(0, Math.floor((nowSec - Number(at)) / 60));
}

export const queueLabel = (n: number) => (n > 0 ? `A-${String(n).padStart(3, "0")}` : "");

type T = (key: string, vars?: Record<string, unknown>) => string;

// ticketTitle is a card's header: "Meja 6 · R1" (a table, with its round),
// "A-032 · Bawa pulang" (a counter order), "Ojol · GoFood F-118".
export function ticketTitle(tk: Pick<KitchenTicket, "tableName" | "round" | "queueNo" | "orderType" | "orderName" | "kind">, t: T): string {
  const round = tk.kind === TicketKind.VOID ? "" : ` · R${tk.round}`;
  if (tk.tableName) return `${t(`${MK}table`, { name: tk.tableName })}${round}`;
  if (tk.orderType === OrderType.OJOL) return [t(`${MK}type.ojol`), tk.orderName || queueLabel(tk.queueNo)].filter(Boolean).join(" · ");
  const type = tk.orderType === OrderType.TAKEAWAY ? t(`${MK}type.takeaway`) : t(`${MK}type.dineIn`);
  return [queueLabel(tk.queueNo), tk.orderName, type].filter(Boolean).join(" · ");
}

// ageText: "baru" in the first minute, then "N mnt".
export function ageText(createdAt: bigint, nowSec: number, t: T): string {
  const m = minutesSince(createdAt, nowSec);
  return m < 1 ? t(`${MK}new`) : t(`${MK}minutes`, { n: m });
}

// sortForScreen: one card per ticket, the oldest left; a BATAL ticket goes
// first so the cook stops making it.
export function sortForScreen<T extends Pick<KitchenTicket, "createdAt" | "kind" | "id">>(ts: readonly T[]): T[] {
  return [...ts].sort((a, b) => {
    const va = a.kind === TicketKind.VOID ? 0 : 1;
    const vb = b.kind === TicketKind.VOID ? 0 : 1;
    if (va !== vb) return va - vb;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  });
}

// Void log periods (the phone mockup's chips): today, 7 days, 30 days.
export type VoidPeriod = "today" | "7d" | "30d";

export function periodFrom(p: VoidPeriod, now: Date): number {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (p === "7d") d.setDate(d.getDate() - 6);
  if (p === "30d") d.setDate(d.getDate() - 29);
  return Math.floor(d.getTime() / 1000);
}

// Reasons offered when a dish the kitchen already had is taken off (the
// mockup's "tamu ganti pesanan", "salah input").
export const VOID_REASONS = ["changed", "mistake", "tooLong", "left"] as const;
