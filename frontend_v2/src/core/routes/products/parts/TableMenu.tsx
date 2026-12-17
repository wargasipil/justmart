import { IconButton, Menu, Portal } from "@chakra-ui/react";
import { icons } from "@wargasipil/san-ui-kit";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import type { StockUnitGroup, StockUnitsByBase } from "../model/stockUnit";
import { type OptionalColumn, optionalColumns } from "../prefs";

export interface TableMenuProps {
  hidden: ReadonlySet<OptionalColumn>;
  onToggleColumn(c: OptionalColumn): void;
  groups: readonly StockUnitGroup[];
  stockUnits: StockUnitsByBase;
  onStockUnit(base: string, pack: string): void;
  onExport(): void;
}

// columnLabel: a column's name in the Kolom list (the table headers' words).
export function columnLabel(t: (k: string) => string, c: OptionalColumn): string {
  switch (c) {
    case "category":
      return t("v2.products.col.category");
    case "stock":
      return t("v2.products.col.stock");
    case "price":
      return t("v2.products.col.price");
    default:
      return t(`inventory.products.${c}`);
  }
}

// TableMenu is the toolbar's "..." on the right (kit guidelines section 6,
// rule 1; design: "Atur kolom / Ekspor CSV" in "..."): which columns show,
// the unit each base unit's stock is read in ("Satuan stok", the old list's
// Units popover), and Ekspor CSV. Desktop only: the phone filter sheet holds
// the stock unit and the export.
export function TableMenu({ hidden, onToggleColumn, groups, stockUnits, onStockUnit, onExport }: TableMenuProps) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }} closeOnSelect={false}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" color="brand.fg" hideBelow="md" aria-label={t("v2.products.menu.more")} data-testid="table-menu">
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="56" maxH="min(32rem, 80vh)" overflowY="auto">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel>{t("v2.products.menu.columns")}</Menu.ItemGroupLabel>
              {optionalColumns.map((c) => (
                <Menu.CheckboxItem key={c} value={c} checked={!hidden.has(c)} onCheckedChange={() => onToggleColumn(c)}>
                  {columnLabel(t, c)}
                  <Menu.ItemIndicator />
                </Menu.CheckboxItem>
              ))}
            </Menu.ItemGroup>
            {groups.map((g) => (
              <Fragment key={g.baseName}>
                <Menu.Separator />
                <Menu.ItemGroup>
                  <Menu.ItemGroupLabel>{t("v2.products.menu.stockIn", { unit: g.baseName })}</Menu.ItemGroupLabel>
                  <Menu.RadioItemGroup
                    value={stockUnits[g.baseName] && g.packs.includes(stockUnits[g.baseName]) ? stockUnits[g.baseName] : ""}
                    onValueChange={({ value }) => onStockUnit(g.baseName, value ?? "")}
                  >
                    <Menu.RadioItem value="">
                      {t("v2.products.menu.baseUnit", { unit: g.baseName })}
                      <Menu.ItemIndicator />
                    </Menu.RadioItem>
                    {g.packs.map((p) => (
                      <Menu.RadioItem key={p} value={p}>
                        {p}
                        <Menu.ItemIndicator />
                      </Menu.RadioItem>
                    ))}
                  </Menu.RadioItemGroup>
                </Menu.ItemGroup>
              </Fragment>
            ))}
            <Menu.Separator />
            <Menu.Item value="export" closeOnSelect onSelect={onExport}>
              <icons.download />
              {t("v2.products.menu.export")}
            </Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
