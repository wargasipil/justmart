import { useQuery } from "@tanstack/react-query";

import { PerformanceGranularity, SalePaymentStatus, SaleStatus } from "@gen/pos_iface/v1/sale_pb";

import { prescriptionClient, saleClient } from "../../lib/clients";
import { addDays, localDay } from "../../lib/metrics";
import { statusOfQuick } from "../prescriptions/model/rx";
import { type Period, type Range, windowsOf } from "./model/dashboard";
import { total } from "./queries";

// The cashier's dashboard: their own sales, read live (GetMyPerformance and
// ListSales are always scoped to the caller for a cashier or an apoteker).

export interface MyFigures {
  revenue: number;
  count: number;
  items: number;
  // bucket key -> revenue ("YYYY-MM-DDTHH" for today, "YYYY-MM-DD" else)
  buckets: Record<string, number>;
  // today only: the same day last week, by hour
  lastWeek: Record<string, number>;
}

const unixOf = (day: string) => Math.floor(new Date(`${day}T00:00:00`).getTime() / 1000);

// useMyFigures: the signed-in cashier's own sales (GetMyPerformance, always
// self-scoped): per hour today with the same day last week, per day for the
// longer periods. Read live from the sales, not the event-fed metrics.
export function useMyFigures(period: Period) {
  return useQuery({
    queryKey: ["dashboard", "mine", period],
    queryFn: async (): Promise<MyFigures> => {
      const today = localDay();
      const { now } = windowsOf(period, today);
      const hourly = period === "today";
      const ask = (r: Range) =>
        saleClient.getMyPerformance({
          fromUnix: BigInt(unixOf(r.from)),
          toUnix: BigInt(unixOf(addDays(r.to, 1))),
          granularity: hourly ? PerformanceGranularity.HOUR : PerformanceGranularity.DAY,
        });
      const lastWeekDay = addDays(today, -7);
      const [mine, before] = await Promise.all([ask(now), hourly ? ask({ from: lastWeekDay, to: lastWeekDay }) : Promise.resolve(undefined)]);
      return {
        revenue: Number(mine.totalRevenue),
        count: Number(mine.totalSalesCount),
        items: Number(mine.totalItemsSold),
        buckets: Object.fromEntries(mine.buckets.map((b) => [b.dayKey, Number(b.revenue)])),
        lastWeek: Object.fromEntries((before?.buckets ?? []).map((b) => [b.dayKey, Number(b.revenue)])),
      };
    },
    refetchOnMount: "always",
  });
}

// useMyLastSale: the cashier's latest finished sale (any day).
export function useMyLastSale(userId: string) {
  return useQuery({
    queryKey: ["dashboard", "lastSale", userId],
    queryFn: async () => {
      const res = await saleClient.listSales({ status: SaleStatus.COMPLETED, cashierUserId: userId, limit: 1 });
      const s = res.sales[0];
      return s ? { id: s.id, no: s.saleNo, at: Number(s.completedAt) } : null;
    },
    enabled: !!userId,
    refetchOnMount: "always",
  });
}

// useShiftTodos: prescriptions waiting to be filled (pharmacy) and the
// cashier's own credit sales still owed.
export function useShiftTodos(userId: string, pharmacy: boolean) {
  return useQuery({
    queryKey: ["dashboard", "shift", userId, pharmacy],
    queryFn: async () => {
      const [rx, unpaid] = await Promise.allSettled([
        pharmacy ? total(prescriptionClient.listPrescriptions({ status: statusOfQuick("active"), limit: 1 })) : Promise.resolve(0),
        saleClient.getSalesSummary({ paymentStatus: SalePaymentStatus.UNPAID, cashierUserId: userId }).then((r) => Number(r.saleCount)),
      ]);
      return {
        rxWaiting: rx.status === "fulfilled" ? rx.value : undefined,
        myUnpaid: unpaid.status === "fulfilled" ? unpaid.value : undefined,
      };
    },
    enabled: !!userId,
    refetchOnMount: "always",
  });
}
