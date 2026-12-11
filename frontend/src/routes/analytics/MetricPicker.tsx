import { Box, Button, Checkbox, Flex, HStack, Input, Popover, Portal, Stack, Text } from "@chakra-ui/react";
import { Boxes, ChevronRight, Landmark, type LucideIcon, Plus, ShoppingCart } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import {
  METRICS,
  type MetricCategory,
  type MetricDef,
  type TableGroup,
  canReadBy,
  metricCategories,
  metricSlug,
} from "../../lib/analytics/catalogue";
import { categoryLabel, groupPlural, metricLabel } from "./labels";

export const CATEGORY_ICON: Record<MetricCategory, LucideIcon> = {
  sales: ShoppingCart,
  stock: Boxes,
  finance: Landmark,
};

// ADD METRIC — a popover over drill-down columns: the categories on the left, the chosen category's metrics beside
// it; typing searches every category at once, each match named by its path. A metric is TICKED, not chosen-and-
// closed: the popover stays open, so several go on the table in one visit.
//
// A METRIC THE TABLE'S GROUP CANNOT READ IS GREYED, WITH THE REASON — shown, so the owner learns it exists, never
// tickable: the group is what the rows are, and it never changes for a column (a group change drops the metrics
// instead, and says so).
export default function MetricPicker({
  groupBy,
  selected,
  onToggle,
}: {
  groupBy: TableGroup;
  selected: readonly string[];
  onToggle: (metricId: string, on: boolean) => void;
}) {
  const { t } = useTranslation();
  const categories = metricCategories();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<MetricCategory>(categories[0] ?? "sales");
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const matches = q
    ? METRICS.filter((def) => `${categoryLabel(t, def.category)} ${metricLabel(t, def)}`.toLowerCase().includes(q))
    : [];

  const row = (def: MetricDef, withPath: boolean) => {
    const readable = canReadBy(def, groupBy);
    const slug = metricSlug(def.metricId);

    return (
      <Checkbox.Root
        key={def.metricId}
        checked={selected.includes(def.metricId)}
        disabled={!readable}
        onCheckedChange={(e) => onToggle(def.metricId, e.checked === true)}
        alignItems="start"
        px={2}
        py={1.5}
        borderRadius="sm"
        _hover={readable ? { bg: "bg.muted" } : undefined}
        data-testid={`analytics-metric-${slug}`}
      >
        <Checkbox.HiddenInput />
        <Checkbox.Control mt={0.5} />
        <Checkbox.Label flex="1">
          <Stack gap={0}>
            <Text as="span" fontWeight="normal">
              {withPath ? `${categoryLabel(t, def.category)} › ${metricLabel(t, def)}` : metricLabel(t, def)}
            </Text>
            {!readable && (
              <Text as="span" fontSize="xs" fontWeight="normal" color="fg.muted">
                {t("analytics.report.cannotGroup", { groups: groupPlural(t, groupBy) })}
              </Text>
            )}
          </Stack>
        </Checkbox.Label>
      </Checkbox.Root>
    );
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(e) => {
        setOpen(e.open);
        if (e.open) setQuery("");
      }}
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" data-testid="analytics-add-metric">
          <Plus size={16} />
          {t("analytics.report.addMetric")}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content width="auto" maxW="calc(100vw - 2rem)" data-testid="analytics-metric-menu">
            <Popover.Body p={2}>
              <Stack gap={2}>
                <Input
                  size="sm"
                  placeholder={t("analytics.report.searchMetric")}
                  aria-label={t("analytics.report.searchMetric")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />

                {q ? (
                  <Box maxH="280px" overflowY="auto" minW="240px">
                    {matches.length === 0 ? (
                      <Text p={2} fontSize="sm" color="fg.muted">
                        {t("analytics.report.noMetricMatches")}
                      </Text>
                    ) : (
                      <Stack gap={0}>{matches.map((def) => row(def, true))}</Stack>
                    )}
                  </Box>
                ) : (
                  <HStack align="stretch" gap={0}>
                    <Box minW="150px" maxH="280px" overflowY="auto" borderRightWidth="1px" borderColor="border">
                      <Stack gap={0} p={1}>
                        {categories.map((c) => {
                          const Icon = CATEGORY_ICON[c];
                          return (
                            <Button
                              key={c}
                              variant={c === category ? "subtle" : "ghost"}
                              colorPalette={c === category ? "blue" : undefined}
                              size="sm"
                              justifyContent="flex-start"
                              aria-pressed={c === category}
                              onClick={() => setCategory(c)}
                            >
                              <Icon size={16} />
                              <Text as="span" flex="1" textAlign="start" truncate>
                                {categoryLabel(t, c)}
                              </Text>
                              <ChevronRight size={14} />
                            </Button>
                          );
                        })}
                      </Stack>
                    </Box>
                    <Box minW="200px" maxH="280px" overflowY="auto">
                      <Stack gap={0} p={1}>
                        {METRICS.filter((def) => def.category === category).map((def) => row(def, false))}
                      </Stack>
                    </Box>
                  </HStack>
                )}

                <Flex justify="flex-end" borderTopWidth="1px" borderColor="border" pt={2}>
                  <Button size="xs" variant="ghost" onClick={() => setOpen(false)}>
                    {t("analytics.report.done")}
                  </Button>
                </Flex>
              </Stack>
            </Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}
