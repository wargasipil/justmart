import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { type TableGroup, isTimeGroup } from "../../lib/analytics/catalogue";
import { periodLabel } from "../../lib/analytics/view";
import { displayName } from "../../lib/roles";
import { useAccountRefs, useCustomerRefs, useProductRefs, useUserRefs } from "../../queries/refs";

const NONE: string[] = [];

/**
 * THE ROWS' NAMES (Referenced names HARD RULE): an id group's keys are resolved by IDs — one Resolve<Domain> per page,
 * which the report's search already started (prefetchRefs), so the cache is usually warm — and read "—" while they
 * load, never a raw id. A period's key is named from the day itself; the walk-in row of the customer group (key "")
 * reads as walk-in.
 *
 * Named by the group the keys ARE OF (the rows' own group), never the page's: rows kept on screen while a new group
 * loads are still the old group's keys.
 */
export function useRowLabels(group: TableGroup, keys: readonly string[]): (key: string) => string {
  const { t, i18n } = useTranslation();
  const ids = useMemo(() => (isTimeGroup(group) ? NONE : [...keys]), [group, keys]);

  const products = useProductRefs(group === "product" ? ids : NONE);
  const users = useUserRefs(group === "user" ? ids : NONE);
  const customers = useCustomerRefs(group === "customer" ? ids : NONE);
  const accounts = useAccountRefs(group === "account" ? ids : NONE);

  return (key: string) => {
    if (isTimeGroup(group)) {
      return periodLabel(group, key, i18n.language, (date) => t("analytics.report.weekOf", { date }));
    }
    if (group === "customer" && key === "") return t("analytics.report.walkIn");

    const name =
      group === "product"
        ? products.get(key)?.name
        : group === "user"
          ? (() => {
              const u = users.get(key);
              return u ? displayName(u) : undefined;
            })()
          : group === "customer"
            ? customers.get(key)?.name
            : accounts.get(key)?.name;

    return name || "—";
  };
}
