import { Button, useBreakpointValue } from "@chakra-ui/react";
import {
  type Column,
  DataTable,
  DetailPage,
  EmptyState,
  FactList,
  formatShortDate,
  SummaryTiles,
  useT,
} from "@wargasipil/san-ui-kit";
import { FolderPlusIcon, FolderTreeIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { countText, ymdOfUnix } from "../shared";
import { usePack } from "../../../pack/active";
import { type CategoryRow, isGroup, noteOf } from "../tree";
import { CategoryCell } from "./cells";

export interface SummaryPanelProps {
  c: Category;
  // parent is the group a sub-category sits under.
  parent?: Category;
  // count: active products, a group's sub-categories' included.
  count: number;
  subs: number;
  onOpenParent(id: string): void;
}

// SummaryPanel is the first tab (kit guidelines section 5, "Detail pages",
// rule 5): the product count (on a group split into its own and its
// sub-categories'), on a group the sub-category count, then the facts. The
// kit example's "sold in 30 days" and "low stock" tiles are left out: no RPC
// gives them per category.
export function SummaryPanel({ c, parent, count, subs, onOpenParent }: SummaryPanelProps) {
  const { t } = useTranslation();
  const { lang } = useT();
  const { prescriptions: rx, recipes } = usePack().features;
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const d = (k: string) => t(`v2.categories.detail.${k}`);
  const group = isGroup(c);
  const added = ymdOfUnix(c.createdAt);
  const none = t("v2.categories.none");
  const addedText = added
    ? c.createdByName
      ? t("v2.categories.detail.addedBy", { date: formatShortDate(added, lang), who: c.createdByName })
      : formatShortDate(added, lang)
    : none;

  return (
    <DetailPage.Panel value="summary">
      <SummaryTiles.Root mb="4">
        <SummaryTiles.Tile
          label={d("tileProducts")}
          value={countText(count, lang)}
          context={
            group
              ? t("v2.categories.detail.tileProductsGroup", {
                  own: countText(c.productCount, lang),
                  inSubs: countText(count - c.productCount, lang),
                })
              : d("tileProductsSub")
          }
        />
        {group && !phone && <SummaryTiles.Tile label={d("tileSubs")} value={countText(subs, lang)} context={d("tileSubsContext")} />}
      </SummaryTiles.Root>
      <FactList
        align="start"
        items={[
          { id: "name", label: d("factName"), value: c.name },
          {
            id: "parent",
            label: d("factParent"),
            value: parent ? (
              <Button variant="plain" color="brand.fg" p="0" h="auto" onClick={() => onOpenParent(parent.id)}>
                {parent.name}
              </Button>
            ) : (
              d("factNoParent")
            ),
          },
          { id: "note", label: d("factNote"), value: c.note || none },
          ...(rx ? [{ id: "rule", label: d("factRule"), value: c.prescriptionOnly ? d("rxYes") : d("rxNo") }] : []),
          ...(recipes
            ? [{ id: "foodCost", label: d("factFoodCost"), value: c.foodCostTargetBp > 0 ? `≤ ${c.foodCostTargetBp / 100}%` : d("factNoFoodCost") }]
            : []),
          { id: "added", label: d("factAdded"), value: addedText },
        ]}
      />
    </DetailPage.Panel>
  );
}

type SubColumn = "name" | "note" | "count";

export interface SubsPanelProps {
  group: Category;
  // subs are the group's sub-categories with their product counts.
  subs: readonly CategoryRow[];
  onOpen(c: Category): void;
  // onAddSub is there for managers only.
  onAddSub?(): void;
}

// SubsPanel is a group's Sub-categories tab: its sub-categories with their
// description and product count; a row opens one. Add sub-category sits
// beside the tab's title.
export function SubsPanel({ group, subs, onOpen, onAddSub }: SubsPanelProps) {
  const { t } = useTranslation();
  const rx = usePack().features.prescriptions;
  const columns = useMemo<Column<CategoryRow, SubColumn>[]>(
    () => [
      { key: "name", header: t("v2.categories.col.name"), value: (r) => r.c.name, cell: (r) => <CategoryCell c={r.c} open={false} />, card: "title" },
      { key: "note", header: t("v2.categories.col.note"), value: (r) => noteOf(r.c, rx ? t("v2.categories.rx") : null) },
      { key: "count", header: t("v2.categories.col.count"), value: (r) => r.count, numeric: true },
    ],
    [t, rx],
  );

  return (
    <DetailPage.Panel
      value="subs"
      actions={
        onAddSub && (
          <Button size="sm" variant="outline" onClick={onAddSub}>
            <FolderPlusIcon />
            {t("v2.categories.row.addSub")}
          </Button>
        )
      }
    >
      <DataTable.Root<CategoryRow, SubColumn>
        rows={subs}
        columns={columns}
        rowKey={(r) => r.c.id}
        defaultSort={{ key: "name" }}
        onRowClick={(r) => onOpen(r.c)}
        label={t("v2.categories.subs.label", { name: group.name })}
        size="sm"
      >
        <DataTable.Table
          empty={
            <EmptyState.Root size="sm">
              <EmptyState.Indicator>
                <FolderTreeIcon />
              </EmptyState.Indicator>
              <EmptyState.Title>{t("v2.categories.subs.empty")}</EmptyState.Title>
              <EmptyState.Description>{t("v2.categories.subs.emptyHint")}</EmptyState.Description>
            </EmptyState.Root>
          }
        />
      </DataTable.Root>
    </DetailPage.Panel>
  );
}
