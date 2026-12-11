// THE LAST REPORT IS REMEMBERED, PER USER, ON THIS DEVICE (CLAUDE.md "Analytics revamp"):
//
//   /analytics?g=…   a link carrying a report   → exactly that report
//   /analytics       the menu's entry (bare)    → this user's remembered report on this device, else the default
//
// The default is Sales by day over the last 30 days, newest first: the old /analytics/daily's question on the metric
// that matches the Dashboard.
//
// Remembered under `justmart_analytics_report_v1:<user id>`, on every change the user makes (never a page turn). Only a
// CUSTOM report is stored: one equal to the default stores nothing and forgets a stored one, so a later default reaches
// whoever never changed it. Storage that is missing or refuses leaves the page on the default, and a stored report is
// read as forgivingly as a link (a metric gone is dropped).

import { REPORT_PARAMS, type ReportState, formatReportState, parseReportState } from "./url";

const STORAGE_PREFIX = "justmart_analytics_report_v1";

/** The default report as a link. */
export const DEFAULT_REPORT_PARAMS = "g=daily&m=metrics%2Fsales&r=30d";

/** The device's storage, as much of it as this file uses — a test hands in its own. */
export type ReportStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function deviceStore(): ReportStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    // A browser that refuses storage (a locked-down profile) throws on the read itself.
    return null;
  }
}

/** Where one user's report is kept on this device. */
export function rememberedKey(userId: string): string {
  return `${STORAGE_PREFIX}:${userId}`;
}

/** Whether a link names a report: any of its keys. A bare link (`/analytics`) is the menu's entry. */
export function carriesReport(params: URLSearchParams): boolean {
  return REPORT_PARAMS.some((name) => params.has(name));
}

export function defaultReportParams(): URLSearchParams {
  return formatReportState(parseReportState(new URLSearchParams(DEFAULT_REPORT_PARAMS)));
}

/** One report as it is compared and stored: the link's own form, on page 0 (the page is never remembered). */
function reportText(state: ReportState): string {
  return formatReportState({ ...state, page: 0 }).toString();
}

/** Whether a report is the default: then nothing is remembered, and Reset has nothing to do. */
export function isDefaultReport(state: ReportState): boolean {
  return reportText(state) === defaultReportParams().toString();
}

/** The remembered report, read as forgivingly as a link; null when none, or the storage refuses. */
export function loadRemembered(key: string, store: ReportStore | null = deviceStore()): ReportState | null {
  try {
    const raw = store?.getItem(key);

    return raw ? parseReportState(new URLSearchParams(raw)) : null;
  } catch {
    return null;
  }
}

/** Remember the report a change made, or forget it when the change made it the default again. */
export function rememberReport(key: string, state: ReportState, store: ReportStore | null = deviceStore()): void {
  try {
    if (isDefaultReport(state)) store?.removeItem(key);
    else store?.setItem(key, reportText(state));
  } catch {
    // Storage refused (full, or locked down): the link still holds the report; only the next bare open loses it.
  }
}

/** Reset: forget the remembered report (the page then opens the default). */
export function forgetReport(key: string, store: ReportStore | null = deviceStore()): void {
  try {
    store?.removeItem(key);
  } catch {
    // Nothing stored that could be read either.
  }
}

/**
 * What a link opens on: null when it carries a report (the link wins). Otherwise the remembered report on page 0, else
 * the default, as a link the page writes into the address bar (so a new tab or a sent link carries it).
 */
export function openingParams(
  params: URLSearchParams,
  key: string,
  store: ReportStore | null = deviceStore(),
): URLSearchParams | null {
  if (carriesReport(params)) return null;

  const remembered = loadRemembered(key, store);
  if (remembered) return formatReportState({ ...remembered, page: 0 });

  return defaultReportParams();
}
