import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AccountType } from "@gen/finance_iface/v1/finance_pb";
import { SaleStatus } from "@gen/pos_iface/v1/sale_pb";
import { POStatus } from "@gen/purchasing_iface/v1/order_pb";

import { catchUpDelay } from "../../lib/catchUp";
import {
  batchClient,
  financeClient,
  prescriptionClient,
  productClient,
  purchaseOrderClient,
  purchaseReceiptClient,
  saleClient,
  stocktakeClient,
  userClient,
} from "../../lib/clients";
import { addDays, loadRows, loadSummary, localDay, METRIC, searchKeys, type Body } from "../../lib/metrics";
import { displayName } from "../../lib/roles";
import { statusOfQuick } from "../prescriptions/model/rx";
import { quickRange } from "../stock/model/expiry";
import { type Activity, overdueBills, type Period, type Range, windowsOf } from "./model/dashboard";

// The dashboards' server state. Sales figures are the event-fed metrics
// (metrics/sales, metrics/sales/items), so they trail a sale by the fold's
// delay: they are read again every time the dashboard opens, and while the
// answer's "as of" is short of the moment it opened (lib/catchUp).

const ALL_LIMIT = 1000;
export const dashKeys = { all: ["dashboard"] as const };

// useOpenedAt is when this dashboard opened (unix ms), for the catch-up.
export function useOpenedAt(): number {
  const [at] = useState(() => Date.now());
  return at;
}

const live = (openedMs: number) => ({
  refetchOnMount: "always" as const,
  refetchInterval: (q: { state: { data: unknown } }) =>
    catchUpDelay((q.state.data as { asOfUnix?: number } | undefined)?.asOfUnix, { openedMs, saleMs: 0 }, Date.now()),
});

const byKey = (rows: Record<string, Body>, field: string) =>
  Object.fromEntries(Object.entries(rows).map(([k, b]) => [k, b[field] ?? 0]));

export interface OwnerFigures {
  revenue: number;
  profit: number;
  count: number;
  items: number;
  prevRevenue: number;
  prevProfit: number;
  prevCount: number;
  asOfUnix?: number;
}

// useOwnerFigures: the period's sales headline and the one before it.
export function useOwnerFigures(period: Period, openedMs: number) {
  return useQuery({
    queryKey: ["dashboard", "owner", period],
    queryFn: async (): Promise<OwnerFigures> => {
      const w = windowsOf(period, localDay());
      const [now, before] = await Promise.all([
        loadSummary([METRIC.sales, METRIC.items], w.now),
        loadSummary([METRIC.sales], w.before),
      ]);
      const s = now.summary[METRIC.sales] ?? {};
      const b = before.summary[METRIC.sales] ?? {};
      return {
        revenue: s.revenue ?? 0,
        profit: s.profit ?? 0,
        count: s.salesCount ?? 0,
        items: now.summary[METRIC.items]?.qtySold ?? 0,
        prevRevenue: b.revenue ?? 0,
        prevProfit: b.profit ?? 0,
        prevCount: b.salesCount ?? 0,
        asOfUnix: now.asOfUnix,
      };
    },
    ...live(openedMs),
  });
}

// useWeekRevenue: revenue per day over the last 14 days (this week's bars,
// last week's dashed line).
export function useWeekRevenue(openedMs: number) {
  return useQuery({
    queryKey: ["dashboard", "week"],
    queryFn: async () => {
      const today = localDay();
      const keys = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
      const res = await loadRows([METRIC.sales], "daily", keys, { from: keys[0]!, to: today });
      return { today, byDay: byKey(res.cells[METRIC.sales] ?? {}, "revenue"), asOfUnix: res.asOfUnix };
    },
    ...live(openedMs),
  });
}

export interface Ranked {
  id: string;
  name: string;
  value: number;
  count?: number;
  unit?: string;
}

export interface RankedList {
  rows: Ranked[];
  asOfUnix?: number;
}

// useBestSellers: the period's top products by units sold (base units), with
// each product's base unit.
export function useBestSellers(range: Range, openedMs: number) {
  return useQuery({
    queryKey: ["dashboard", "best", range],
    queryFn: async (): Promise<RankedList> => {
      const { keys } = await searchKeys(METRIC.items, "qty_sold", "product", range, { max: 5 });
      if (keys.length === 0) return { rows: [] };
      const [rows, products] = await Promise.all([
        loadRows([METRIC.items], "product", keys, range),
        Promise.all(keys.map((id) => productClient.getProduct({ id }).then((r) => r.product, () => undefined))),
      ]);
      return {
        asOfUnix: rows.asOfUnix,
        rows: keys.map((id, i) => {
          const p = products[i];
          return {
            id,
            name: p?.name ?? "—",
            value: rows.cells[METRIC.items]?.[id]?.qtySold ?? 0,
            unit: p ? p.units.find((u) => u.isBase)?.name || p.unit : "",
          };
        }),
      };
    },
    ...live(openedMs),
  });
}

// useCashierRanking: the period's cashiers by revenue, with their sale count.
export function useCashierRanking(range: Range, openedMs: number) {
  return useQuery({
    queryKey: ["dashboard", "cashiers", range],
    queryFn: async (): Promise<RankedList> => {
      const { keys } = await searchKeys(METRIC.sales, "revenue", "user", range, { max: 5 });
      if (keys.length === 0) return { rows: [] };
      const [rows, users] = await Promise.all([loadRows([METRIC.sales], "user", keys, range), userClient.resolveUsers({ ids: keys })]);
      const names = new Map(users.users.map((u) => [u.id, displayName(u)]));
      return {
        asOfUnix: rows.asOfUnix,
        rows: keys
          .map((id) => {
            const b = rows.cells[METRIC.sales]?.[id] ?? {};
            return { id, name: names.get(id) ?? "—", value: b.revenue ?? 0, count: b.salesCount ?? 0 };
          })
          .filter((r) => r.value !== 0 || r.count !== 0),
      };
    },
    ...live(openedMs),
  });
}

// useDrawerCash: money in the shop's cash accounts now (Keuangan).
export function useDrawerCash() {
  return useQuery({
    queryKey: ["dashboard", "cash"],
    queryFn: async () => {
      const res = await financeClient.getAccountsSummary({ type: AccountType.CASH });
      return { balance: Number(res.cashBalance), accounts: res.accountCount };
    },
    refetchOnMount: "always",
  });
}

export const total = (p: Promise<{ total: number }>) => p.then((r) => r.total);

// useOwnerTodos: the counts behind "Perlu tindakan". Each part is asked on its
// own; a failed part leaves its line out rather than failing the list.
export function useOwnerTodos(pharmacy: boolean) {
  return useQuery({
    queryKey: ["dashboard", "todos", pharmacy],
    queryFn: async () => {
      const batch = (q: "expired" | "month") =>
        total(batchClient.listBatches({ onlyInStock: true, dateField: "expiry", ...quickRange(q), limit: 1 }));
      const today = localDay();
      const settled = await Promise.allSettled([
        batch("expired"),
        batch("month"),
        productClient.listLowStock({ limit: 1 }).then((r) => r.total),
        purchaseOrderClient.getPurchaseOrdersSummary({}).then((r) =>
          r.statusCounts
            .filter((c) => c.status === POStatus.PO_STATUS_SENT || c.status === POStatus.PO_STATUS_PARTIALLY_RECEIVED)
            .reduce((a, c) => a + Number(c.count), 0),
        ),
        purchaseOrderClient
          .listPurchaseOrders({ onlyOutstanding: true, limit: ALL_LIMIT })
          .then((r) => overdueBills(r.orders, today).amount),
        saleClient.getReceivablesSummary({}).then((r) => Number(r.overdue)),
        pharmacy ? total(prescriptionClient.listPrescriptions({ status: statusOfQuick("active"), limit: 1 })) : Promise.resolve(0),
      ]);
      const v = (i: number) => (settled[i]?.status === "fulfilled" ? (settled[i] as PromiseFulfilledResult<number>).value : undefined);
      return {
        expired: v(0),
        expiringMonth: v(1),
        lowStock: v(2),
        poWaiting: v(3),
        overdueBills: v(4),
        overdueReceivables: v(5),
        activeRx: v(6),
      };
    },
    refetchOnMount: "always",
  });
}

// useActivity: the newest sales, deliveries received and stocktakes finished.
export function useActivity() {
  return useQuery({
    queryKey: ["dashboard", "activity"],
    queryFn: async (): Promise<Activity[]> => {
      const [sales, receipts, counts] = await Promise.allSettled([
        saleClient.listSales({ status: SaleStatus.COMPLETED, limit: 5 }),
        purchaseReceiptClient.listReceipts({ limit: 5 }),
        stocktakeClient.listStocktakes({ status: "COMPLETED", dateField: "completed", limit: 5 }),
      ]);
      const items: (Activity & { whoId: string })[] = [];
      if (sales.status === "fulfilled")
        for (const s of sales.value.sales)
          items.push({ id: `s${s.id}`, kind: "sold", who: "", whoId: s.cashierUserId, what: s.saleNo, at: Number(s.completedAt), href: `/orders/${s.id}` });
      if (receipts.status === "fulfilled")
        for (const r of receipts.value.receipts)
          if (!r.voidedAt)
            items.push({ id: `r${r.id}`, kind: "received", who: "", whoId: r.receivedBy, what: r.receiptNo, at: Number(r.createdAt), href: `/purchasing/${r.purchaseOrderId}` });
      if (counts.status === "fulfilled")
        for (const c of counts.value.sessions)
          items.push({ id: `c${c.id}`, kind: "counted", who: "", whoId: c.createdBy, what: c.name, at: Number(c.completedAt), href: `/inventory/stocktake/${c.id}` });
      const ids = [...new Set(items.map((a) => a.whoId).filter(Boolean))];
      const users = ids.length ? (await userClient.resolveUsers({ ids })).users : [];
      const names = new Map(users.map((u) => [u.id, displayName(u)]));
      return items.map(({ whoId, ...a }) => ({ ...a, who: names.get(whoId) ?? "—" }));
    },
    refetchOnMount: "always",
  });
}
