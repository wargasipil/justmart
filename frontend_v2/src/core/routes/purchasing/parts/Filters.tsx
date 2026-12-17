import { Button, HStack, IconButton, Menu, NativeSelect, Popover, Portal, Stack, Tag, Text } from "@chakra-ui/react";
import { DataTable, icons } from "@wargasipil/san-ui-kit";
import { CalendarIcon, ChevronDownIcon, DownloadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { SupplierSearch } from "../../priceAgreements/parts/SupplierSearch";
import { type Period, PERIODS } from "../model/period";
import { useSupplierNames } from "../queries";
import { K } from "../words";

const F = `${K}filter.`;

// PeriodMenu picks the months the list covers (this month first). It
// narrows the history: "Perlu tindakan" shows every period.
export function PeriodMenu({ period, onPeriod }: { period: Period; onPeriod(p: Period): void }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-start" }}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" aria-label={`${t(`${F}period`)}: ${t(`${F}p.${period}`)}`} data-testid="period">
          <CalendarIcon />
          {t(`${F}p.${period}`)}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44">
            <Menu.RadioItemGroup value={period} onValueChange={({ value }) => onPeriod(value as Period)}>
              {PERIODS.map((p) => (
                <Menu.RadioItem key={p} value={p}>
                  {t(`${F}p.${p}`)}
                  <Menu.ItemIndicator />
                </Menu.RadioItem>
              ))}
            </Menu.RadioItemGroup>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

export interface SupplierFilterProps {
  supplierId: string;
  onSupplier(id: string): void;
}

// SupplierFilter is the toolbar's Filter: one supplier (searched on the
// server) or any; "· 1" on the button while it filters.
export function SupplierFilter({ supplierId, onSupplier }: SupplierFilterProps) {
  const { t } = useTranslation();
  return (
    <Popover.Root positioning={{ placement: "bottom-start" }}>
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <icons.filter />
          {t(`${F}button`)}
          {supplierId && " · 1"}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="80">
            <Popover.Body>
              <Stack gap="1">
                <Text textStyle="sm" fontWeight="medium">
                  {t("purchasing.supplier")}
                </Text>
                <SupplierSearch value={supplierId} onChange={onSupplier} testId="filter-supplier" />
              </Stack>
            </Popover.Body>
            <Popover.Footer>
              <Button size="sm" variant="ghost" onClick={() => onSupplier("")}>
                {t(`${F}reset`)}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

export interface PhoneFiltersProps extends SupplierFilterProps {
  period: Period;
  onPeriod(p: Period): void;
  onExport(): void;
}

// PhoneFilters is the phone toolbar's one filter button and its sheet: the
// period and the supplier (they apply at once), and Export CSV.
export function PhoneFilters({ period, onPeriod, supplierId, onSupplier, onExport }: PhoneFiltersProps) {
  const { t } = useTranslation();
  return (
    <DataTable.FilterSheet
      count={(period !== "month" ? 1 : 0) + (supplierId ? 1 : 0)}
      onReset={() => {
        onPeriod("month");
        onSupplier("");
      }}
      actions={[{ value: "export", label: t(`${K}export`), icon: <DownloadIcon />, onSelect: onExport }]}
    >
      <DataTable.FilterSheetSection title={t(`${F}period`)}>
        <NativeSelect.Root size="sm">
          <NativeSelect.Field value={period} onChange={(e) => onPeriod(e.target.value as Period)} data-testid="sheet-period">
            {PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`${F}p.${p}`)}
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
      </DataTable.FilterSheetSection>
      <DataTable.FilterSheetSection title={t("purchasing.supplier")}>
        <SupplierSearch value={supplierId} onChange={onSupplier} testId="sheet-supplier" />
      </DataTable.FilterSheetSection>
    </DataTable.FilterSheet>
  );
}

// TableMenu is the toolbar's "...": export the orders shown.
export function TableMenu({ onExport }: { onExport(): void }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" aria-label={t(`${K}more`)} data-testid="table-menu">
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content>
            <Menu.Item value="export" onSelect={onExport}>
              <DownloadIcon />
              {t(`${K}export`)}
            </Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

// SupplierChip shows the supplier filter while it is on, removable.
export function SupplierChip({ supplierId, onSupplier }: SupplierFilterProps) {
  const { t } = useTranslation();
  const s = useSupplierNames(supplierId ? [supplierId] : []).data?.get(supplierId);
  if (!supplierId) return null;
  const label = t(`${F}chipSupplier`, { name: s?.name ?? "…" });
  return (
    <HStack gap="2" mb="3" wrap="wrap" hideBelow="md" data-testid="filter-chips">
      <Tag.Root size="lg" colorPalette="brand" variant="subtle" rounded="md">
        <Tag.Label>{label}</Tag.Label>
        <Tag.EndElement>
          <Tag.CloseTrigger aria-label={t(`${F}remove`, { name: label })} onClick={() => onSupplier("")} />
        </Tag.EndElement>
      </Tag.Root>
    </HStack>
  );
}
