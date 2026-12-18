import { Button, HStack, IconButton, Menu, NativeSelect, Portal, Tag } from "@chakra-ui/react";
import { DataTable, icons } from "@wargasipil/san-ui-kit";
import { ChevronDownIcon, DownloadIcon, UserIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { type PeriodPickerProps, PeriodSheetSections } from "../../../app/period/PeriodPicker";
import { K } from "../words";

export interface Cashier {
  id: string;
  name: string;
}

export interface CashierFilterProps {
  cashiers: readonly Cashier[];
  cashierId: string;
  onCashier(id: string): void;
}

// CashierFilter (managers): one cashier or all. A cashier always sees only
// their own sales (the server scopes it), so they get no such filter.
export function CashierFilter({ cashiers, cashierId, onCashier }: CashierFilterProps) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-start" }}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <UserIcon />
          {cashierId ? (cashiers.find((c) => c.id === cashierId)?.name ?? t(`${K}filterCashier`)) : t(`${K}filterAny`)}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48" maxH="80" overflowY="auto">
            <Menu.RadioItemGroup value={cashierId || "any"} onValueChange={({ value }) => onCashier(value === "any" ? "" : value)}>
              <Menu.RadioItem value="any">
                {t(`${K}filterAny`)}
                <Menu.ItemIndicator />
              </Menu.RadioItem>
              {cashiers.map((c) => (
                <Menu.RadioItem key={c.id} value={c.id}>
                  {c.name}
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

export interface PhoneFiltersProps extends CashierFilterProps {
  // period: the shared period control (quick choices + Pilih tanggal).
  period: PeriodPickerProps;
  periodOn: boolean;
  onResetPeriod(): void;
  onExport(): void;
  canFilterCashier: boolean;
}

// PhoneFilters: the phone toolbar's one filter button and its sheet (period,
// cashier for managers) with Export CSV.
export function PhoneFilters({ period, periodOn, onResetPeriod, cashiers, cashierId, onCashier, onExport, canFilterCashier }: PhoneFiltersProps) {
  const { t } = useTranslation();
  return (
    <DataTable.FilterSheet
      count={(periodOn ? 1 : 0) + (cashierId ? 1 : 0)}
      onReset={() => {
        onResetPeriod();
        onCashier("");
      }}
      actions={[{ value: "export", label: t(`${K}export`), icon: <DownloadIcon />, onSelect: onExport }]}
    >
      <PeriodSheetSections {...period} />
      {canFilterCashier && (
        <DataTable.FilterSheetSection title={t(`${K}filterCashier`)}>
          <NativeSelect.Root size="sm">
            <NativeSelect.Field value={cashierId} onChange={(e) => onCashier(e.target.value)} data-testid="sheet-cashier">
              <option value="">{t(`${K}filterAny`)}</option>
              {cashiers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </DataTable.FilterSheetSection>
      )}
    </DataTable.FilterSheet>
  );
}

// TableMenu: the toolbar's "..." with Export CSV.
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

// CashierChip: the cashier filter while it is on, removable.
export function CashierChip({ cashiers, cashierId, onCashier }: CashierFilterProps) {
  const { t } = useTranslation();
  if (!cashierId) return null;
  const label = t(`${K}chipCashier`, { name: cashiers.find((c) => c.id === cashierId)?.name ?? "…" });
  return (
    <HStack gap="2" mb="3" wrap="wrap" hideBelow="md" data-testid="filter-chips">
      <Tag.Root size="lg" colorPalette="brand" variant="subtle" rounded="md">
        <Tag.Label>{label}</Tag.Label>
        <Tag.EndElement>
          <Tag.CloseTrigger aria-label={t(`${K}chipRemove`, { name: label })} onClick={() => onCashier("")} />
        </Tag.EndElement>
      </Tag.Root>
    </HStack>
  );
}
