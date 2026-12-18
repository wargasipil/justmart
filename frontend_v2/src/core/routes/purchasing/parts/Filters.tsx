import { Button, HStack, IconButton, Menu, Popover, Portal, Stack, Tag, Text } from "@chakra-ui/react";
import { DataTable, icons } from "@wargasipil/san-ui-kit";
import { DownloadIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { type PeriodPickerProps, PeriodSheetSections } from "../../../app/period/PeriodPicker";
import { SupplierSearch } from "../../priceAgreements/parts/SupplierSearch";
import { useMakerNames, useSupplierNames } from "../queries";
import { K } from "../words";
import { MakerSearch } from "./MakerSearch";

const F = `${K}filter.`;

// The list's who-filters: the supplier who sold the order and the pabrik a
// line is sourced from (an order matches when ANY of its lines is from it,
// which is what a recall asks).
export interface WhoFilterProps {
  supplierId: string;
  onSupplier(id: string): void;
  manufacturerId: string;
  onManufacturer(id: string): void;
}

const onCount = (p: WhoFilterProps) => (p.supplierId ? 1 : 0) + (p.manufacturerId ? 1 : 0);

// SupplierFilter is the toolbar's Filter (md and up): one supplier and one
// pabrik, each searched on the server; "· n" on the button while any is on.
export function SupplierFilter(props: WhoFilterProps) {
  const { t } = useTranslation();
  const { supplierId, onSupplier, manufacturerId, onManufacturer } = props;
  const n = onCount(props);
  return (
    <Popover.Root positioning={{ placement: "bottom-start" }}>
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <icons.filter />
          {t(`${F}button`)}
          {n > 0 && ` · ${n}`}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="80">
            <Popover.Body>
              <Stack gap="4">
                <Stack gap="1">
                  <Text textStyle="sm" fontWeight="medium">
                    {t("purchasing.supplier")}
                  </Text>
                  <SupplierSearch value={supplierId} onChange={onSupplier} testId="filter-supplier" />
                </Stack>
                <Stack gap="1">
                  <Text textStyle="sm" fontWeight="medium">
                    {t(`${F}maker`)}
                  </Text>
                  <MakerSearch value={manufacturerId} onChange={onManufacturer} testId="filter-maker" />
                </Stack>
              </Stack>
            </Popover.Body>
            <Popover.Footer>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onSupplier("");
                  onManufacturer("");
                }}
              >
                {t(`${F}reset`)}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

export interface PhoneFiltersProps extends WhoFilterProps {
  period: PeriodPickerProps;
  // periodOn: the period differs from the page's start (counts on the badge).
  periodOn: boolean;
  onResetPeriod(): void;
  onExport(): void;
}

// PhoneFilters is the phone toolbar's one filter button and its sheet: which
// date, the period (quick choices + Pilih tanggal), the supplier and the
// pabrik (they apply at once), and Export CSV.
export function PhoneFilters({ period, periodOn, onResetPeriod, onExport, ...who }: PhoneFiltersProps) {
  const { t } = useTranslation();
  return (
    <DataTable.FilterSheet
      count={(periodOn ? 1 : 0) + onCount(who)}
      onReset={() => {
        onResetPeriod();
        who.onSupplier("");
        who.onManufacturer("");
      }}
      actions={[{ value: "export", label: t(`${K}export`), icon: <DownloadIcon />, onSelect: onExport }]}
    >
      <PeriodSheetSections {...period} />
      <DataTable.FilterSheetSection title={t("purchasing.supplier")}>
        <SupplierSearch value={who.supplierId} onChange={who.onSupplier} testId="sheet-supplier" />
      </DataTable.FilterSheetSection>
      <DataTable.FilterSheetSection title={t(`${F}maker`)}>
        <MakerSearch value={who.manufacturerId} onChange={who.onManufacturer} testId="sheet-maker" />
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

function FilterTag({ label, onRemove }: { label: string; onRemove(): void }) {
  const { t } = useTranslation();
  return (
    <Tag.Root size="lg" colorPalette="brand" variant="subtle" rounded="md">
      <Tag.Label>{label}</Tag.Label>
      <Tag.EndElement>
        <Tag.CloseTrigger aria-label={t(`${F}remove`, { name: label })} onClick={onRemove} />
      </Tag.EndElement>
    </Tag.Root>
  );
}

// SupplierChip shows the supplier and pabrik filters while they are on,
// each removable (md and up).
export function SupplierChip({ supplierId, onSupplier, manufacturerId, onManufacturer }: WhoFilterProps) {
  const { t } = useTranslation();
  const s = useSupplierNames(supplierId ? [supplierId] : []).data?.get(supplierId);
  const m = useMakerNames(manufacturerId ? [manufacturerId] : []).data?.get(manufacturerId);
  if (!supplierId && !manufacturerId) return null;
  return (
    <HStack gap="2" mb="3" wrap="wrap" hideBelow="md" data-testid="filter-chips">
      {supplierId && <FilterTag label={t(`${F}chipSupplier`, { name: s?.name ?? "…" })} onRemove={() => onSupplier("")} />}
      {manufacturerId && <FilterTag label={t(`${F}chipMaker`, { name: m?.name ?? "…" })} onRemove={() => onManufacturer("")} />}
    </HStack>
  );
}
