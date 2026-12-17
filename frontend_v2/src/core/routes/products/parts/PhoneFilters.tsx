import { Button, Flex, NativeSelect } from "@chakra-ui/react";
import { DataTable, DatePicker, fromIsoDate, icons, toDateValue } from "@wargasipil/san-ui-kit";
import { CheckIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { categoryTree } from "../categories";
import type { StockUnitGroup, StockUnitsByBase } from "../model/stockUnit";
import { filterCount, noPanelFilter, type PanelFilter } from "./FilterButton";

export interface PhoneFiltersProps {
  filter: PanelFilter;
  categories: readonly Category[];
  onChange(f: PanelFilter): void;
  groups: readonly StockUnitGroup[];
  stockUnits: StockUnitsByBase;
  onStockUnit(base: string, pack: string): void;
  onExport(): void;
}

interface Choice {
  value: string;
  label: string;
}

// Chips: a pick-one row of 44 px chips inside the sheet.
function Chips({ options, value, onChange, testId }: { options: readonly Choice[]; value: string; onChange(v: string): void; testId: string }) {
  return (
    <Flex gap="2" wrap="wrap" data-testid={testId}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Button
            key={o.value || "any"}
            minH="11"
            size="sm"
            rounded="full"
            variant={on ? "subtle" : "outline"}
            colorPalette={on ? "brand" : "gray"}
            aria-pressed={on}
            onClick={() => onChange(o.value)}
          >
            {on && <CheckIcon />}
            {o.label}
          </Button>
        );
      })}
    </Flex>
  );
}

// PhoneFilters is the products list's one filter button on phones (kit
// guidelines section 6: the sheet holds the desktop Filter panel and the
// "..." items): the category, active or archived, "not counted since", the
// unit each base unit's stock is read in, then Ekspor CSV. Filters apply as
// they are tapped; from md on it shows nothing.
export function PhoneFilters({ filter, categories, onChange, groups, stockUnits, onStockUnit, onExport }: PhoneFiltersProps) {
  const { t } = useTranslation();
  const set = (part: Partial<PanelFilter>) => onChange({ ...filter, ...part });
  const tree = categoryTree(categories);
  const opname = filter.opnameBefore ? fromIsoDate(filter.opnameBefore) : null;
  return (
    <DataTable.FilterSheet
      count={filterCount(filter)}
      onReset={() => onChange(noPanelFilter)}
      sort={false}
      actions={[{ value: "export", label: t("v2.products.menu.export"), icon: <icons.download aria-hidden />, onSelect: onExport }]}
    >
      <DataTable.FilterSheetSection title={t("v2.products.col.category")}>
        <NativeSelect.Root size="lg">
          <NativeSelect.Field
            aria-label={t("v2.products.col.category")}
            value={filter.categoryId}
            onChange={(e) => set({ categoryId: e.target.value })}
            data-testid="sheet-category"
          >
            <option value="">{t("v2.products.filter.allCategories")}</option>
            {tree.map(({ group, subs }) => (
              <optgroup key={group.id} label={group.label}>
                <option value={group.id}>{t("v2.products.filter.wholeGroup", { name: group.label })}</option>
                {subs.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      </DataTable.FilterSheetSection>
      <DataTable.FilterSheetSection title={t("v2.products.filter.status")}>
        <Chips
          testId="sheet-status"
          options={[
            { value: "active", label: t("inventory.products.tabActive") },
            { value: "archived", label: t("inventory.products.tabArchived") },
          ]}
          value={filter.archived ? "archived" : "active"}
          onChange={(v) => set({ archived: v === "archived" })}
        />
      </DataTable.FilterSheetSection>
      <DataTable.FilterSheetSection title={t("inventory.products.opnameBefore")}>
        <DatePicker
          value={opname ? toDateValue(opname) : null}
          onValueChange={({ iso }) => set({ opnameBefore: iso ?? "" })}
          label={t("inventory.products.opnameBefore")}
        />
      </DataTable.FilterSheetSection>
      {groups.map((g) => (
        <DataTable.FilterSheetSection key={g.baseName} title={t("v2.products.menu.stockIn", { unit: g.baseName })}>
          <Chips
            testId={`sheet-unit-${g.baseName}`}
            options={[{ value: "", label: t("v2.products.menu.baseUnit", { unit: g.baseName }) }, ...g.packs.map((p) => ({ value: p, label: p }))]}
            value={stockUnits[g.baseName] && g.packs.includes(stockUnits[g.baseName]) ? stockUnits[g.baseName] : ""}
            onChange={(v) => onStockUnit(g.baseName, v)}
          />
        </DataTable.FilterSheetSection>
      ))}
    </DataTable.FilterSheet>
  );
}
