import { Button, HStack, NativeSelect, Popover, Portal, Stack, Tag, Text } from "@chakra-ui/react";
import { DataTable, type DataTableFilterSheetAction, DateRangePicker, fromIsoDate, icons, toDateValue } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { expiryText, useLang } from "../format";
import type { Period } from "../period";

export interface FiltersProps {
  warehouses: readonly Warehouse[];
  warehouseId: string;
  onWarehouse(id: string): void;
  period: Period | null;
  onPeriod(p: Period | null): void;
}

const F = "v2.transfers.filter.";

// FilterFields: the warehouse the list is about ("" = every warehouse; a
// warehouse = the transfers from OR to it) and the period (the kit's
// DateRangePicker; none = all time). Applied as they change.
function FilterFields({ warehouses, warehouseId, onWarehouse, period, onPeriod }: FiltersProps) {
  const { t } = useTranslation();
  const start = period ? fromIsoDate(period.start) : null;
  const end = period ? fromIsoDate(period.end) : null;
  return (
    <Stack gap="4">
      <Stack gap="1">
        <Text textStyle="sm" fontWeight="medium">
          {t(`${F}warehouse`)}
        </Text>
        <NativeSelect.Root size="sm">
          <NativeSelect.Field value={warehouseId} onChange={(e) => onWarehouse(e.target.value)} data-testid="filter-warehouse">
            <option value="">{t(`${F}allWarehouses`)}</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </NativeSelect.Field>
          <NativeSelect.Indicator />
        </NativeSelect.Root>
        <Text textStyle="xs" color="ink.muted">
          {t(`${F}warehouseHint`)}
        </Text>
      </Stack>
      <DateRangePicker
        label={t(`${F}period`)}
        placeholder={t(`${F}allTime`)}
        value={start && end ? [toDateValue(start), toDateValue(end)] : null}
        onValueChange={({ iso }) => onPeriod(iso ? { start: iso[0], end: iso[1] } : null)}
        data-testid="filter-period"
      />
    </Stack>
  );
}

// FilterButton is the desktop Filter panel; FilterSheet the phone's filter
// button next to the search box (kit DataTable.FilterSheet).
export function FilterButton(p: FiltersProps) {
  const { t } = useTranslation();
  return (
    <Popover.Root positioning={{ placement: "bottom-start" }}>
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <icons.filter />
          {p.period ? t(`${F}count`, { n: 1 }) : t(`${F}button`)}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="80">
            <Popover.Body>
              <FilterFields {...p} />
            </Popover.Body>
            <Popover.Footer>
              <Button size="sm" variant="ghost" onClick={() => p.onPeriod(null)}>
                {t(`${F}reset`)}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

export function FilterSheet({ actions, ...p }: FiltersProps & { actions?: readonly DataTableFilterSheetAction[] }) {
  const { t } = useTranslation();
  return (
    <DataTable.FilterSheet count={p.period ? 1 : 0} onReset={() => p.onPeriod(null)} actions={actions}>
      <DataTable.FilterSheetSection title={t(`${F}button`)}>
        <FilterFields {...p} />
      </DataTable.FilterSheetSection>
    </DataTable.FilterSheet>
  );
}

// FilterChips: the warehouse in view (always one), and the period when set
// (removable).
export function FilterChips({ warehouse, period, onClearPeriod }: { warehouse?: Warehouse; period: Period | null; onClearPeriod(): void }) {
  const { t } = useTranslation();
  const lang = useLang();
  const label = period ? `${expiryText(period.start, lang, "")} – ${expiryText(period.end, lang, "")}` : "";
  return (
    <HStack gap="2" mb="3" wrap="wrap">
      {warehouse && (
        <Tag.Root size="lg" variant="subtle" rounded="md">
          <Tag.Label>{`${t(`${F}warehouse`)}: ${warehouse.name}`}</Tag.Label>
        </Tag.Root>
      )}
      {period && (
        <Tag.Root size="lg" colorPalette="brand" variant="subtle" rounded="md">
          <Tag.Label>{label}</Tag.Label>
          <Tag.EndElement>
            <Tag.CloseTrigger aria-label={t(`${F}remove`, { name: label })} onClick={onClearPeriod} />
          </Tag.EndElement>
        </Tag.Root>
      )}
    </HStack>
  );
}
