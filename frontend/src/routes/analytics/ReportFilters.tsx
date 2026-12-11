import { Box, Flex, Stack, Text } from "@chakra-ui/react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import AccountSelect from "../../components/AccountSelect";
import CashierFilterSelect from "../../components/CashierFilterSelect";
import DateRangeFilter from "../../components/DateRangeFilter";
import EnumSelect from "../../components/EnumSelect";
import SearchableSelect from "../../components/SearchableSelect";
import type { Customer } from "../../gen/customer_iface/v1/customer_pb";
import type { Product } from "../../gen/inventory_iface/v1/product_pb";
import type { FilterType, MetricDef, TableGroup } from "../../lib/analytics/catalogue";
import type { ReportSort } from "../../lib/analytics/provider";
import type { ReportState } from "../../lib/analytics/url";
import { formatSort } from "../../lib/analytics/url";
import { sortChoices } from "../../lib/analytics/view";
import type { DateRange } from "../../lib/dateRange";
import { displayName } from "../../lib/roles";
import { searchCustomers } from "../../queries/customers";
import { searchProducts } from "../../queries/products";
import { useAccountRefs, useCustomerRefs, useProductRefs, useUserRefs } from "../../queries/refs";
import { fieldLabel, filterLabel } from "./labels";

type EntityFilters = Pick<ReportState, "product" | "user" | "customer" | "accounts">;

const one = (id: string) => (id ? [id] : []);

// THE FILTERS EVERY CHOSEN METRIC SHARES — the date range always (every metric requires it); a product, a cashier, a
// customer or an account only while EVERY metric on the table can be narrowed by it, so every number on screen keeps
// answering the same question. A metric added later that cannot use a set filter clears it, and the page says so.
//
// A phone has no column headings to tap, so the sort sits here too, as a select (hidden from md up).
export default function ReportFilters({
  shared,
  range,
  values,
  onRangeChange,
  onFilterChange,
  groupBy,
  defs,
  sort,
  onSortChange,
}: {
  shared: FilterType[];
  range: DateRange;
  values: EntityFilters;
  onRangeChange: (range: DateRange) => void;
  onFilterChange: (next: Partial<EntityFilters>) => void;
  groupBy: TableGroup;
  defs: MetricDef[];
  sort: ReportSort | null;
  onSortChange: (sort: ReportSort) => void;
}) {
  const { t } = useTranslation();
  const on = (f: FilterType) => shared.includes(f);

  // The picked entity's name for each trigger, resolved by its id (a link or a remembered report sets only the id).
  const product = useProductRefs(on("product") ? one(values.product) : []).get(values.product);
  const user = useUserRefs(on("user") ? one(values.user) : []).get(values.user);
  const customer = useCustomerRefs(on("customer") ? one(values.customer) : []).get(values.customer);
  const account = useAccountRefs(on("account") ? values.accounts.slice(0, 1) : []).get(values.accounts[0] ?? "");

  const sorts = useMemo(
    () =>
      sortChoices(groupBy, defs).map((s) => ({
        value: formatSort(s),
        sort: s,
        label:
          s.by === "key"
            ? t("analytics.report.sortOption", {
                field: t("analytics.report.period"),
                order: t(`analytics.report.dateDir.${s.dir}`),
              })
            : t("analytics.report.sortOption", {
                field: fieldLabel(t, defs.find((d) => d.metricId === s.metricId)!, s.field),
                order: t(`analytics.report.dir.${s.dir}`),
              }),
      })),
    [groupBy, defs, t],
  );

  return (
    <Flex gap={2} wrap="wrap" align="center" data-testid="analytics-filters">
      <DateRangeFilter value={range} onChange={onRangeChange} />
      {on("product") && (
        <Box>
          <SearchableSelect<Product>
            value={values.product || null}
            onChange={(id) => onFilterChange({ product: id })}
            loadOptions={searchProducts}
            itemToString={(p) => p.name}
            itemToValue={(p) => p.id}
            selectedLabel={product?.name}
            placeholder={t("analytics.report.all.product")}
            ariaLabel={filterLabel(t, "product")}
            size="sm"
            width="220px"
          />
        </Box>
      )}
      {on("user") && (
        <CashierFilterSelect
          value={values.user}
          onChange={(id) => onFilterChange({ user: id })}
          selectedLabel={user ? displayName(user) : undefined}
          ariaLabel={filterLabel(t, "user")}
        />
      )}
      {on("customer") && (
        <Box>
          <SearchableSelect<Customer>
            value={values.customer || null}
            onChange={(id) => onFilterChange({ customer: id })}
            loadOptions={searchCustomers}
            itemToString={(c) => c.name}
            itemToValue={(c) => c.id}
            selectedLabel={customer?.name}
            placeholder={t("analytics.report.all.customer")}
            ariaLabel={filterLabel(t, "customer")}
            size="sm"
            width="220px"
          />
        </Box>
      )}
      {on("account") && (
        <AccountSelect
          value={values.accounts[0] ?? ""}
          onChange={(id) => onFilterChange({ accounts: one(id) })}
          selectedLabel={account?.name}
          placeholder={t("analytics.report.all.account")}
          ariaLabel={filterLabel(t, "account")}
          size="sm"
          width="220px"
        />
      )}
      {sorts.length > 0 && (
        <Stack hideFrom="md" gap={1} w="full">
          <Text fontSize="xs" color="fg.muted">
            {t("analytics.report.sortBy")}
          </Text>
          <EnumSelect
            size="sm"
            ariaLabel={t("analytics.report.sortBy")}
            value={sort ? formatSort(sort) : null}
            onChange={(v) => {
              const picked = sorts.find((s) => s.value === v);
              if (picked) onSortChange(picked.sort);
            }}
            items={sorts}
            itemToString={(s) => s.label}
            itemToValue={(s) => s.value}
          />
        </Stack>
      )}
    </Flex>
  );
}
