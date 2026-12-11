// THE METRIC CATALOGUE (CLAUDE.md "Analytics revamp", ported from warehouse_revamp's features/analytic/catalogue.ts).
//
// Every metric is read off its generated descriptor with `getOption`: its id, its filters, its groups, each number
// field's stat type and whether a table may sort by it. So the screen states nothing the proto already does (there is
// no catalogue RPC — decision B). What the proto does NOT carry is the screen's own: the label key and the picker
// category.
//
// A new metric is one line in METRICS once its service serves it. A new SERVICE also adds its client to CLIENTS.
//
// No React and no network here: the page, the provider and the tests all read the same entries.

import { type DescField, type DescMessage, getOption } from "@bufbuild/protobuf";

import {
  FieldStatType,
  FilterType as PbFilterType,
  GroupType as PbGroupType,
  field_stat_type,
  metric,
  metric_sort,
} from "../../gen/metric_iface/v1/metric_pb";
import {
  SalesItemsMetricSchema,
  SalesMetricSchema,
  SalesRefundsMetricSchema,
} from "../../gen/pos_iface/v1/sale_analytic_pb";
import { ReadyStockMetricSchema } from "../../gen/inventory_iface/v1/stock_analytic_pb";
import { FinanceAccountsMetricSchema } from "../../gen/finance_iface/v1/finance_analytic_pb";

// ── groups ──────────────────────────────────────────────────────────────────────────────────────

/** What a row is (GroupType). `summary` is the headline's, never a table's. */
export type GroupType =
  | "summary"
  | "daily"
  | "weekly"
  | "monthly"
  | "yearly"
  | "product"
  | "user"
  | "customer"
  | "account";

/** A group a TABLE can be read by: every GroupType but the headline's. */
export type TableGroup = Exclude<GroupType, "summary">;

export type TimeGroup = "daily" | "weekly" | "monthly" | "yearly";

/** An id group: a row is an entity, named by a resolve-by-IDs lookup. */
export type IdGroup = "product" | "user" | "customer" | "account";

/** Every table group in the order the group select lists them: periods first, then entities. */
export const TABLE_GROUPS: readonly TableGroup[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "product",
  "user",
  "customer",
  "account",
];

export function isTimeGroup(group: GroupType): group is TimeGroup {
  return group === "daily" || group === "weekly" || group === "monthly" || group === "yearly";
}

export function isIdGroup(group: GroupType): group is IdGroup {
  return group === "product" || group === "user" || group === "customer" || group === "account";
}

/** The proto's GroupType for each of ours, and back. */
export const PB_GROUP: Record<GroupType, PbGroupType> = {
  summary: PbGroupType.SUMMARY,
  daily: PbGroupType.DAILY,
  weekly: PbGroupType.WEEKLY,
  monthly: PbGroupType.MONTHLY,
  yearly: PbGroupType.YEARLY,
  product: PbGroupType.PRODUCT,
  user: PbGroupType.USER,
  customer: PbGroupType.CUSTOMER,
  account: PbGroupType.ACCOUNT,
};

const GROUP_OF = new Map<PbGroupType, GroupType>(
  (Object.entries(PB_GROUP) as [GroupType, PbGroupType][]).map(([g, pb]) => [pb, g]),
);

// ── filters ─────────────────────────────────────────────────────────────────────────────────────

/** What a metric can be narrowed by (FilterType). Paging is not a filter. */
export type FilterType = "dateRange" | "product" | "user" | "customer" | "account";

/** Every filter, in the order the filter bar shows them. The date range is required by every metric. */
export const FILTER_TYPES: readonly FilterType[] = ["dateRange", "product", "user", "customer", "account"];

const FILTER_OF = new Map<PbFilterType, FilterType>([
  [PbFilterType.DATE_RANGE, "dateRange"],
  [PbFilterType.PRODUCT, "product"],
  [PbFilterType.USER, "user"],
  [PbFilterType.CUSTOMER, "customer"],
  [PbFilterType.ACCOUNT, "account"],
]);

// ── fields ──────────────────────────────────────────────────────────────────────────────────────

/**
 * How a figure reads — the proto's FieldStatType, one for one: a count that happened (QTY), money that moved
 * (CURRENCY), money at a moment (POSITION), units at a moment (QTY_POSITION), a rate 0..1 (RATIO).
 *
 * A position is never added up over time: a period's figure is its value at the period's end, and the headline is the
 * range's end. The service serves both; the screen only draws what it is given.
 */
export type FieldKind = "count" | "money" | "position" | "unitsPosition" | "ratio";

export interface MetricField {
  /** The proto field name: what a sort names and what a URL carries. */
  name: string;
  /** The generated TS property name (`sales_count` → `salesCount`). */
  localName: string;
  kind: FieldKind;
  canSort: boolean;
}

function kindOf(statType: FieldStatType): FieldKind | undefined {
  switch (statType) {
    case FieldStatType.QTY:
      return "count";
    case FieldStatType.CURRENCY:
      return "money";
    case FieldStatType.POSITION:
      return "position";
    case FieldStatType.QTY_POSITION:
      return "unitsPosition";
    case FieldStatType.RATIO:
      return "ratio";
    default:
      return undefined;
  }
}

/** Money of either kind (moved or held) — formatted as Rupiah. */
export function isMoneyKind(kind: FieldKind): boolean {
  return kind === "money" || kind === "position";
}

// ── metrics ─────────────────────────────────────────────────────────────────────────────────────

/** The services that serve metrics. Each has its own `<Domain>AnalyticService { MetricSearch, MetricData }`. */
export type AnalyticService = "sale" | "stock" | "finance";

/** The picker's categories, in the order it lists them. */
export type MetricCategory = "sales" | "stock" | "finance";

export const METRIC_CATEGORIES: readonly MetricCategory[] = ["sales", "stock", "finance"];

export interface MetricDef {
  metricId: string;
  /** The i18n key under `analytics.metric.` (the screen's own, not the proto's). */
  labelKey: string;
  /** Which service answers it: `MetricSearch` when it ranks, `MetricData` always. */
  service: AnalyticService;
  category: MetricCategory;
  supportedFilters: FilterType[];
  requiredFilters: FilterType[];
  /** Always includes `summary`. */
  supportedGroupBy: GroupType[];
  fields: MetricField[];
  /** The generated message: the provider reads the answer's fields through it. */
  schema: DescMessage;
}

const known = <T>(values: (T | undefined)[]): T[] => values.filter((v): v is T => v !== undefined);

function fieldOf(f: DescField): MetricField | undefined {
  const kind = kindOf(getOption(f, field_stat_type));
  if (!kind) return undefined;

  return { name: f.name, localName: f.localName, kind, canSort: getOption(f, metric_sort).canSort };
}

/**
 * A served metric, read off its message. Only the fields carrying a `field_stat_type` are figures; the app refuses to
 * boot on a metric number field without one, so in practice that is every field.
 */
export function servedMetric(
  schema: DescMessage,
  labelKey: string,
  service: AnalyticService,
  category: MetricCategory,
): MetricDef {
  const option = getOption(schema, metric);

  return {
    metricId: option.metricId,
    labelKey,
    service,
    category,
    supportedFilters: known(option.supportedFilters.map((f) => FILTER_OF.get(f))),
    requiredFilters: known(option.requiredFilters.map((f) => FILTER_OF.get(f))),
    supportedGroupBy: known(option.supportedGroupBy.map((g) => GROUP_OF.get(g))),
    fields: known(schema.fields.map(fieldOf)),
    schema,
  };
}

/** Every metric the screen offers, in the picker's order within each category. */
export const METRICS: readonly MetricDef[] = [
  // Per SALE: revenue includes the service fee, so it matches the Dashboard.
  servedMetric(SalesMetricSchema, "sales", "sale", "sales"),
  // Per SALE LINE: revenue excludes the fee, which belongs to the sale, not to a product.
  servedMetric(SalesItemsMetricSchema, "salesItems", "sale", "sales"),
  // Per REFUNDED SALE, on the refund's day: keyed and filtered like Sales (the sale's cashier and customer).
  servedMetric(SalesRefundsMetricSchema, "salesRefunds", "sale", "sales"),
  servedMetric(ReadyStockMetricSchema, "readyStock", "stock", "stock"),
  // Every account, whichever warehouse is active: an account is the shop's. Balances at the period's start and end,
  // money in and out by kind between them.
  servedMetric(FinanceAccountsMetricSchema, "financeAccounts", "finance", "finance"),
];

export function metricById(metricId: string): MetricDef | undefined {
  return METRICS.find((m) => m.metricId === metricId);
}

/** The defs of these ids, unknown ones skipped, in the given order. */
export function defsOf(metricIds: readonly string[]): MetricDef[] {
  return known(metricIds.map(metricById));
}

export function fieldByName(def: MetricDef, name: string): MetricField | undefined {
  return def.fields.find((f) => f.name === name);
}

/** A metric id as a test id: `metrics/sales/items` → `metrics-sales-items`. */
export function metricSlug(metricId: string): string {
  return metricId.replaceAll("/", "-");
}

/** The categories that hold at least one metric, in METRIC_CATEGORIES' order. */
export function metricCategories(): MetricCategory[] {
  return METRIC_CATEGORIES.filter((c) => METRICS.some((m) => m.category === c));
}

/**
 * The groups the group select offers: those at least one metric can be read by. So the Account group appears by itself
 * the day a metric declares it, and never before (a group no metric reads would be an empty table).
 */
export function tableGroups(): TableGroup[] {
  return TABLE_GROUPS.filter((g) => METRICS.some((m) => m.supportedGroupBy.includes(g)));
}

/** Whether a metric can be read by a group — the picker greys out the ones that cannot. */
export function canReadBy(def: MetricDef, group: GroupType): boolean {
  return def.supportedGroupBy.includes(group);
}

/**
 * The filters the bar may show: those EVERY chosen metric supports, so every number on screen answers the same
 * question. With no metric chosen, only the date range (it is required by every metric).
 */
export function sharedFilters(defs: readonly MetricDef[]): FilterType[] {
  if (defs.length === 0) return ["dateRange"];

  return FILTER_TYPES.filter((f) => defs.every((d) => d.supportedFilters.includes(f)));
}
