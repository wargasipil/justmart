import { Button, Checkbox, HStack, Popover, Portal, Stack, Tag, Text } from "@chakra-ui/react";
import { DataTable, icons } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useSupplierRefs } from "../queries";
import { K } from "../words";
import { SupplierSearch } from "./SupplierSearch";

// The list toolbar's filter pieces (kit agreements FilterMenu / FilterChips /
// PhoneFilters): one supplier and "show archived" (which adds the
// Diarsipkan chip).

export interface AgrFilter {
  supplierId: string;
  archived: boolean;
}

export const noFilter: AgrFilter = { supplierId: "", archived: false };
export const filterCount = (f: AgrFilter) => (f.supplierId ? 1 : 0) + (f.archived ? 1 : 0);

function ArchivedBox({ checked, onChange }: { checked: boolean; onChange(on: boolean): void }) {
  const { t } = useTranslation();
  return (
    <Checkbox.Root colorPalette="brand" checked={checked} onCheckedChange={(e) => onChange(e.checked === true)}>
      <Checkbox.HiddenInput />
      <Checkbox.Control />
      <Checkbox.Label>{t(`${K}filter.archived`)}</Checkbox.Label>
    </Checkbox.Root>
  );
}

// FilterButton (desktop): a small panel with the supplier search and the
// archived box, Reset and Apply.
export function FilterButton({ filter, onApply }: { filter: AgrFilter; onApply(f: AgrFilter): void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(filter);
  const n = filterCount(filter);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(e) => {
        setOpen(e.open);
        if (e.open) setDraft(filter);
      }}
      positioning={{ placement: "bottom-start" }}
    >
      <Popover.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <icons.filter />
          {n > 0 ? t(`${K}filter.count`, { n }) : t(`${K}filter.button`)}
        </Button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content w="80">
            <Popover.Header>
              <Popover.Title fontWeight="semibold">{t(`${K}filter.title`)}</Popover.Title>
            </Popover.Header>
            <Popover.Body>
              <Stack gap="3">
                <Stack gap="1.5">
                  <Text textStyle="sm" fontWeight="medium">
                    {t(`${K}filter.supplier`)}
                  </Text>
                  <SupplierSearch value={draft.supplierId} onChange={(supplierId) => setDraft({ ...draft, supplierId })} testId="filter-supplier" />
                </Stack>
                <ArchivedBox checked={draft.archived} onChange={(archived) => setDraft({ ...draft, archived })} />
              </Stack>
            </Popover.Body>
            <Popover.Footer justifyContent="space-between">
              <Button size="sm" variant="ghost" onClick={() => setDraft(noFilter)}>
                {t(`${K}filter.reset`)}
              </Button>
              <Button
                size="sm"
                colorPalette="brand"
                onClick={() => {
                  onApply(draft);
                  setOpen(false);
                }}
              >
                {t(`${K}filter.apply`)}
              </Button>
            </Popover.Footer>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

// PhoneFilters is the phone toolbar's one filter button and its sheet; the
// choices apply at once.
export function PhoneFilters({ filter, onChange }: { filter: AgrFilter; onChange(f: AgrFilter): void }) {
  const { t } = useTranslation();
  return (
    <DataTable.FilterSheet count={filterCount(filter)} onReset={() => onChange(noFilter)} sort={false}>
      <DataTable.FilterSheetSection title={t(`${K}filter.supplier`)}>
        <SupplierSearch value={filter.supplierId} onChange={(supplierId) => onChange({ ...filter, supplierId })} testId="sheet-supplier" />
      </DataTable.FilterSheetSection>
      <DataTable.FilterSheetSection title={t(`${K}chip.archived`)}>
        <ArchivedBox checked={filter.archived} onChange={(archived) => onChange({ ...filter, archived })} />
      </DataTable.FilterSheetSection>
    </DataTable.FilterSheet>
  );
}

// FilterChips show the filters that are on, each removable, with "Hapus semua".
export function FilterChips({ filter, onChange }: { filter: AgrFilter; onChange(f: AgrFilter): void }) {
  const { t } = useTranslation();
  const supplier = useSupplierRefs(filter.supplierId ? [filter.supplierId] : []).data?.get(filter.supplierId);
  if (filterCount(filter) === 0) return null;
  const chips = [
    filter.supplierId && {
      id: "supplier",
      label: t(`${K}filter.chipSupplier`, { name: supplier?.name ?? "…" }),
      clear: () => onChange({ ...filter, supplierId: "" }),
    },
    filter.archived && { id: "archived", label: t(`${K}filter.chipArchived`), clear: () => onChange({ ...filter, archived: false }) },
  ].filter((c) => !!c);
  return (
    <HStack gap="2" mb="3" wrap="wrap" hideBelow="md" data-testid="filter-chips">
      {chips.map((c) => (
        <Tag.Root key={c.id} size="lg" colorPalette="brand" variant="subtle" rounded="md">
          <Tag.Label>{c.label}</Tag.Label>
          <Tag.EndElement>
            <Tag.CloseTrigger aria-label={t(`${K}filter.remove`, { name: c.label })} onClick={c.clear} />
          </Tag.EndElement>
        </Tag.Root>
      ))}
      <Button size="xs" variant="ghost" color="ink.muted" onClick={() => onChange(noFilter)}>
        {t(`${K}filter.clearAll`)}
      </Button>
    </HStack>
  );
}
