// THE OLD ANALYTICS LINKS (CLAUDE.md "Analytics"). Before the composed report, analytics was three pages —
// /analytics/daily, /analytics/product and /analytics/user — and five older paths (sales, margins, operations,
// profitability, inventory) already pointed at Daily. A bookmark or a link in a chat still names them, so each one
// opens the report that asks the SAME question: what a row was (the group) and which figures were its columns.
//
//   Daily    revenue, COGS and profit + ready and ongoing stock, per day     → Sales + Ready stock by day
//   Product  the same per product (line revenue, without the service fee)    → Product sales + Ready stock by product
//   User     revenue, COGS and profit per cashier (stock was refused there)  → Sales by cashier
//
// Each over the last 30 days, the old pages' opening range. The link is written through url.ts, so it is exactly the
// form the page writes itself, and a test proves every metric here survives the page's forgiving read (a misspelt id
// would otherwise be dropped in silence and open a report with fewer columns).

import { formatReportState, parseReportState } from "./url";

/** The three old pages, by their path segment. */
export type LegacyPage = "daily" | "product" | "user";

/** Each old page's report, as a link's query. */
export const LEGACY_REPORTS: Record<LegacyPage, string> = {
  daily: "g=daily&m=metrics/sales,metrics/stock/ready&r=30d",
  product: "g=product&m=metrics/sales/items,metrics/stock/ready&r=30d",
  user: "g=user&m=metrics/sales&r=30d",
};

/** The older paths that already opened Daily (before the three pages existed); they still do. */
export const LEGACY_DAILY_ALIASES = ["sales", "margins", "operations", "profitability", "inventory"] as const;

/** Where an old page's link lands: `/analytics?…`, the report it showed. */
export function legacyReportLink(page: LegacyPage): string {
  return `/analytics?${formatReportState(parseReportState(new URLSearchParams(LEGACY_REPORTS[page])))}`;
}
