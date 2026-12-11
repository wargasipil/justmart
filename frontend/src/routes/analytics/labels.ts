// The report's words: a metric's, a field's, a group's, a filter's and a chart's name, all through i18n. Kept in one
// place so the table, the headline, the graph, the picker and the toasts name a thing the same way.

import type { TFunction } from "i18next";

import type { FieldKind, FilterType, MetricCategory, MetricDef, TableGroup } from "../../lib/analytics/catalogue";

export function metricLabel(t: TFunction, def: MetricDef): string {
  return t(`analytics.metric.${def.labelKey}`);
}

/**
 * A field's name: its metric's own wording when it has one (`analytics.fieldOf.<metric>.<field>`), else the shared
 * field name. Two metrics may share a field (both sale metrics have `cogs`); the table groups them under their metric,
 * and the headline and the graph say which metric a figure is of.
 */
export function fieldLabel(t: TFunction, def: MetricDef, name: string): string {
  return t(`analytics.fieldOf.${def.labelKey}.${name}`, { defaultValue: t(`analytics.field.${name}`) });
}

/** What one row is: Day, Product, Cashier… */
export function groupLabel(t: TFunction, group: TableGroup): string {
  return t(`analytics.report.group.${group}`);
}

/** What the rows are, in a sentence: days, products, cashiers… */
export function groupPlural(t: TFunction, group: TableGroup): string {
  return t(`analytics.report.groupPlural.${group}`);
}

export function filterLabel(t: TFunction, filter: FilterType): string {
  return t(`analytics.report.filter.${filter}`);
}

export function categoryLabel(t: TFunction, category: MetricCategory): string {
  return t(`analytics.report.category.${category}`);
}

/** A chart's title: the kind of number it draws. */
export function kindLabel(t: TFunction, kind: FieldKind): string {
  return t(`analytics.report.graph.${kind}`);
}
