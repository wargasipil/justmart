import { Button, Flex, HStack, Tag, Text } from "@chakra-ui/react";
import { RotateCcw } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import EnumSelect from "../../components/EnumSelect";
import { type MetricDef, type TableGroup, metricSlug, tableGroups } from "../../lib/analytics/catalogue";
import { groupLabel, metricLabel } from "./labels";
import MetricPicker, { CATEGORY_ICON } from "./MetricPicker";

// THE TABLE'S SHAPE — what a row is (one group for the whole table) and which metrics are its columns: a chip per
// chosen metric, whose × takes its columns away, and the Add metric popover. Reset brings the default report back.
export default function ReportShape({
  groupBy,
  defs,
  onGroupChange,
  onToggleMetric,
  onReset,
  canReset,
}: {
  groupBy: TableGroup;
  defs: MetricDef[];
  onGroupChange: (group: TableGroup) => void;
  onToggleMetric: (metricId: string, on: boolean) => void;
  onReset: () => void;
  canReset: boolean;
}) {
  const { t } = useTranslation();
  // EnumSelect memoizes its labels on the items' identity: rebuild them when the language changes.
  const groups = useMemo(() => tableGroups().map((g) => ({ value: g, label: groupLabel(t, g) })), [t]);

  return (
    <Flex gap={3} align="center" wrap="wrap" data-testid="analytics-shape">
      <HStack gap={2}>
        <Text fontSize="sm" fontWeight="medium" color="fg.muted" whiteSpace="nowrap">
          {t("analytics.report.groupBy")}
        </Text>
        <EnumSelect
          size="sm"
          width="10rem"
          ariaLabel={t("analytics.report.groupBy")}
          value={groupBy}
          onChange={(v) => onGroupChange(v as TableGroup)}
          items={groups}
          itemToString={(g) => g.label}
          itemToValue={(g) => g.value}
        />
      </HStack>
      {defs.map((def) => {
        const Icon = CATEGORY_ICON[def.category];
        const label = metricLabel(t, def);
        return (
          <Tag.Root key={def.metricId} size="lg" variant="surface" data-testid={`analytics-chip-${metricSlug(def.metricId)}`}>
            <Tag.StartElement>
              <Icon />
            </Tag.StartElement>
            <Tag.Label>{label}</Tag.Label>
            <Tag.EndElement>
              <Tag.CloseTrigger
                aria-label={t("analytics.report.removeMetric", { metric: label })}
                onClick={() => onToggleMetric(def.metricId, false)}
              />
            </Tag.EndElement>
          </Tag.Root>
        );
      })}
      <MetricPicker groupBy={groupBy} selected={defs.map((d) => d.metricId)} onToggle={onToggleMetric} />
      {canReset && (
        <Button size="sm" variant="ghost" ms="auto" onClick={onReset}>
          <RotateCcw size={14} />
          {t("analytics.report.reset")}
        </Button>
      )}
    </Flex>
  );
}
