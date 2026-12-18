import { create, createFileRegistry, setExtension } from "@bufbuild/protobuf";
import {
  FieldDescriptorProto_Label,
  FieldDescriptorProto_Type,
  type FieldOptions,
  FieldOptionsSchema,
  FileDescriptorProtoSchema,
  MessageOptionsSchema,
} from "@bufbuild/protobuf/wkt";
import { describe, expect, it } from "vitest";

import {
  FieldStatType,
  FilterType,
  GroupType,
  MetricOptionSchema,
  SortOptionSchema,
  field_stat_type,
  file_metric_iface_v1_metric,
  metric,
  metric_sort,
} from "../../gen/metric_iface/v1/metric_pb";
import {
  METRICS,
  canReadBy,
  defsOf,
  isIdGroup,
  isTimeGroup,
  metricById,
  metricCategories,
  metricSlug,
  servedMetric,
  sharedFilters,
  tableGroups,
} from "./catalogue";

// The catalogue is read off the generated descriptors (decision B: no catalogue RPC). These pin what the proto
// declares (pos_iface/v1/sale_analytic.proto, inventory_iface/v1/stock_analytic.proto), so a contract change that the
// screen would silently follow shows up here.

const SALES = "metrics/sales";
const ITEMS = "metrics/sales/items";
const REFUNDS = "metrics/sales/refunds";
const READY = "metrics/stock/ready";
const ACCOUNTS = "metrics/finance/accounts";

describe("the catalogue, read off the descriptors", () => {
  it("names every served metric by its proto id, with its service and category", () => {
    expect(METRICS.map((m) => [m.metricId, m.service, m.category])).toEqual([
      [SALES, "sale", "sales"],
      [ITEMS, "sale", "sales"],
      [REFUNDS, "sale", "sales"],
      [READY, "stock", "stock"],
      [ACCOUNTS, "finance", "finance"],
    ]);
  });

  it("reads each metric's filters and groups from its `metric` option", () => {
    const sales = metricById(SALES)!;
    expect(sales.supportedFilters).toEqual(["dateRange", "user", "customer"]);
    expect(sales.requiredFilters).toEqual(["dateRange"]);
    expect(sales.supportedGroupBy).toEqual(["summary", "daily", "weekly", "monthly", "yearly", "user", "customer"]);

    // Refunds are keyed and filtered like Sales, so the two share a table and a filter bar.
    const refunds = metricById(REFUNDS)!;
    expect(refunds.supportedFilters).toEqual(sales.supportedFilters);
    expect(refunds.requiredFilters).toEqual(["dateRange"]);
    expect(refunds.supportedGroupBy).toEqual(sales.supportedGroupBy);

    const ready = metricById(READY)!;
    expect(ready.supportedFilters).toEqual(["dateRange", "product"]);
    expect(ready.supportedGroupBy).toEqual(["summary", "daily", "weekly", "monthly", "yearly", "product"]);

    const accounts = metricById(ACCOUNTS)!;
    expect(accounts.supportedFilters).toEqual(["dateRange", "account"]);
    expect(accounts.requiredFilters).toEqual(["dateRange"]);
    expect(accounts.supportedGroupBy).toEqual(["summary", "daily", "weekly", "monthly", "yearly", "account"]);
  });

  it("reads every field's stat type and sortability from its field options, in the proto's order", () => {
    expect(metricById(SALES)!.fields).toEqual([
      { name: "revenue", localName: "revenue", kind: "money", canSort: true },
      { name: "cogs", localName: "cogs", kind: "money", canSort: true },
      { name: "profit", localName: "profit", kind: "money", canSort: true },
      { name: "sales_count", localName: "salesCount", kind: "count", canSort: true },
      { name: "service_fee", localName: "serviceFee", kind: "money", canSort: true },
      { name: "discount", localName: "discount", kind: "money", canSort: true },
      { name: "service_charge", localName: "serviceCharge", kind: "money", canSort: true },
    ]);
    expect(metricById(READY)!.fields.map((f) => [f.name, f.kind])).toEqual([
      ["units", "unitsPosition"],
      ["value", "position"],
      ["ongoing", "unitsPosition"],
      ["expiring_units", "unitsPosition"],
      ["expiring_value", "position"],
    ]);
    expect(metricById(REFUNDS)!.fields).toEqual([
      { name: "refund_count", localName: "refundCount", kind: "count", canSort: true },
      { name: "refund_amount", localName: "refundAmount", kind: "money", canSort: true },
      { name: "restocked_count", localName: "restockedCount", kind: "count", canSort: true },
    ]);
    // The balances are positions; every movement is money. Each field is a column, in the proto's order.
    expect(metricById(ACCOUNTS)!.fields.map((f) => [f.name, f.kind])).toEqual([
      ["opening_balance", "position"],
      ["money_in", "money"],
      ["money_out", "money"],
      ["closing_balance", "position"],
      ["sales_in", "money"],
      ["refunds_out", "money"],
      ["supplier_payments_out", "money"],
      ["transfers_in", "money"],
      ["transfers_out", "money"],
      ["capital_in", "money"],
      ["capital_out", "money"],
      ["adjustments_in", "money"],
      ["adjustments_out", "money"],
      ["opening_entries_in", "money"],
      ["income_in", "money"],
      ["income_out", "money"],
      ["expenses_in", "money"],
      ["expenses_out", "money"],
    ]);
  });

  it("finds a metric by id and skips the unknown", () => {
    expect(metricById("metrics/gone")).toBeUndefined();
    expect(defsOf([READY, "metrics/gone", SALES]).map((d) => d.metricId)).toEqual([READY, SALES]);
    expect(metricSlug(ITEMS)).toBe("metrics-sales-items");
  });

  it("offers only the groups some metric can be read by, periods first", () => {
    expect(tableGroups()).toEqual(["daily", "weekly", "monthly", "yearly", "product", "user", "customer", "account"]);
    expect(isTimeGroup("weekly")).toBe(true);
    expect(isTimeGroup("product")).toBe(false);
    expect(isIdGroup("customer")).toBe(true);
    expect(isIdGroup("summary")).toBe(false);
  });

  it("offers only the categories that hold a metric", () => {
    expect(metricCategories()).toEqual(["sales", "stock", "finance"]);
  });

  it("says which groups a metric can be read by", () => {
    expect(canReadBy(metricById(READY)!, "user")).toBe(false);
    expect(canReadBy(metricById(ITEMS)!, "product")).toBe(true);
    expect(canReadBy(metricById(SALES)!, "product")).toBe(false);
  });

  it("reads a field without metric_sort as unsortable, and one without a stat type as no figure", () => {
    // Every served field today is sortable and typed, so a descriptor built here shows the other two cases.
    const optionsWith = <T,>(set: (o: FieldOptions) => T) => {
      const o = create(FieldOptionsSchema);
      set(o);
      return o;
    };
    const metricOptions = create(MessageOptionsSchema);
    setExtension(metricOptions, metric, create(MetricOptionSchema, {
      metricId: "metrics/test",
      supportedFilters: [FilterType.DATE_RANGE],
      requiredFilters: [FilterType.DATE_RANGE],
      supportedGroupBy: [GroupType.SUMMARY, GroupType.DAILY],
    }));

    const file = create(FileDescriptorProtoSchema, {
      name: "test/test_metric.proto",
      package: "test.v1",
      syntax: "proto3",
      dependency: ["metric_iface/v1/metric.proto"],
      messageType: [
        {
          name: "TestMetric",
          options: metricOptions,
          field: [
            {
              name: "shown",
              number: 1,
              type: FieldDescriptorProto_Type.INT64,
              label: FieldDescriptorProto_Label.OPTIONAL,
              jsonName: "shown",
              options: optionsWith((o) => setExtension(o, field_stat_type, FieldStatType.QTY)),
            },
            {
              name: "ranked",
              number: 2,
              type: FieldDescriptorProto_Type.INT64,
              label: FieldDescriptorProto_Label.OPTIONAL,
              jsonName: "ranked",
              options: optionsWith((o) => {
                setExtension(o, field_stat_type, FieldStatType.CURRENCY);
                setExtension(o, metric_sort, create(SortOptionSchema, { canSort: true }));
              }),
            },
            { name: "note", number: 3, type: FieldDescriptorProto_Type.INT64, label: FieldDescriptorProto_Label.OPTIONAL, jsonName: "note" },
          ],
        },
      ],
    });
    const registry = createFileRegistry(file, (name) => (name === "metric_iface/v1/metric.proto" ? file_metric_iface_v1_metric : undefined));
    const def = servedMetric(registry.getMessage("test.v1.TestMetric")!, "test", "sale", "sales");

    expect(def.metricId).toBe("metrics/test");
    expect(def.supportedGroupBy).toEqual(["summary", "daily"]);
    expect(def.fields).toEqual([
      { name: "shown", localName: "shown", kind: "count", canSort: false },
      { name: "ranked", localName: "ranked", kind: "money", canSort: true },
    ]);
  });
});

describe("shared filters", () => {
  it("are those every chosen metric supports", () => {
    expect(sharedFilters(defsOf([SALES]))).toEqual(["dateRange", "user", "customer"]);
    expect(sharedFilters(defsOf([SALES, ITEMS]))).toEqual(["dateRange", "user"]);
    expect(sharedFilters(defsOf([ITEMS, READY]))).toEqual(["dateRange", "product"]);
    expect(sharedFilters(defsOf([SALES, READY]))).toEqual(["dateRange"]);
  });

  it("are the date range alone with no metric chosen", () => {
    expect(sharedFilters([])).toEqual(["dateRange"]);
  });
});
