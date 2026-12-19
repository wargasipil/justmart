// The restaurant reports' server reads (card R10): the owner dashboard and one
// Analitik tab at a time, plus the shifts and voids tabs' lists. Keys start
// with "restoReports"; a sale anywhere refreshes them on the next open (the
// dashboard re-reads every time it opens).
import { createClient } from "@connectrpc/connect";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { RestoReportService, type RestoReportView } from "@gen/pos_iface/v1/resto_report_pb";
import { ShiftService, ShiftStatus } from "@gen/pos_iface/v1/shift_pb";

import { transport } from "../../../core/lib/transport";
import { activeWarehouseId } from "../../../core/lib/warehouse";
import type { UnixWindow } from "../../../core/lib/period";

export const reportClient = createClient(RestoReportService, transport);
const shiftClient = createClient(ShiftService, transport);

const KEY = ["restoReports"] as const;

export function useRestoDashboard(now: UnixWindow, before: UnixWindow) {
  return useQuery({
    queryKey: [...KEY, "dashboard", activeWarehouseId(), now, before],
    queryFn: () =>
      reportClient.getRestoDashboard({
        fromUnix: now.fromUnix,
        toUnix: now.toUnix,
        prevFromUnix: before.fromUnix,
        prevToUnix: before.toUnix,
      }),
    refetchOnMount: "always",
    placeholderData: keepPreviousData,
  });
}

export function useRestoReport(view: RestoReportView, w: UnixWindow, enabled = true) {
  return useQuery({
    queryKey: [...KEY, "report", activeWarehouseId(), view, w],
    queryFn: () => reportClient.getRestoReport({ fromUnix: w.fromUnix, toUnix: w.toUnix, view }),
    placeholderData: keepPreviousData,
    enabled,
  });
}

// useClosedShifts: the drawers closed in the range (Analitik's Shift tab).
export function useClosedShifts(w: UnixWindow, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, "shifts", activeWarehouseId(), w],
    queryFn: async () =>
      (await shiftClient.listShifts({ status: ShiftStatus.CLOSED, closedFrom: w.fromUnix, closedTo: w.toUnix, limit: 200 })).shifts,
    placeholderData: keepPreviousData,
    enabled,
  });
}
