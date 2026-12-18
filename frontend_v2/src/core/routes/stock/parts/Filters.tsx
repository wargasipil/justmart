import { Button, Flex, HStack, IconButton, Menu, Portal, Tag } from "@chakra-ui/react";
import { DataTable, type DataTableFilterSheetAction, icons } from "@wargasipil/san-ui-kit";
import { CheckIcon, ChevronDownIcon, FilterIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

// The toolbar parts the three stock lists share, as in the kit's stock
// example (templates/stock/parts FilterMenu, FilterChips, PhoneFilters,
// PeriodMenu): one radio group per filter on desktop, removable chips for the
// filters on, and on phones one filter button whose sheet holds every group.

const K = "v2.stock.";

export interface FilterOption {
  value: string;
  label: string;
}

export interface FilterGroup {
  // name says what the group filters ("Jenis"); value is the option on ("" = any).
  name: string;
  value: string;
  options: readonly FilterOption[];
  onChange(value: string | null): void;
  // noAny: a choice that is always set (period, warehouse): no "Semua" first.
  noAny?: boolean;
}

// FilterMenu is the toolbar's Filter (md and up).
export function FilterMenu({ groups, on }: { groups: readonly FilterGroup[]; on: number }) {
  const { t } = useTranslation();
  if (groups.length === 0) return null;
  return (
    <Menu.Root positioning={{ placement: "bottom-start" }}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" data-testid="filter">
          <FilterIcon />
          {t(`${K}filter`)}
          {on > 0 && ` · ${on}`}
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="52" maxH="80" overflowY="auto">
            {groups.map((g, i) => (
              <Menu.ItemGroup key={g.name}>
                {i > 0 && <Menu.Separator />}
                <Menu.ItemGroupLabel>{g.name}</Menu.ItemGroupLabel>
                <Menu.RadioItemGroup value={g.value || "any"} onValueChange={({ value }) => g.onChange(value === "any" ? null : value)}>
                  {!g.noAny && (
                    <Menu.RadioItem value="any">
                      {t(`${K}filterAny`)}
                      <Menu.ItemIndicator />
                    </Menu.RadioItem>
                  )}
                  {g.options.map((o) => (
                    <Menu.RadioItem key={o.value} value={o.value}>
                      {o.label}
                      <Menu.ItemIndicator />
                    </Menu.RadioItem>
                  ))}
                </Menu.RadioItemGroup>
              </Menu.ItemGroup>
            ))}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

// ChoiceMenu is a one-group menu button (the warehouse, the period): its
// label is the choice on. md and up; phones pick it in the filter sheet.
export function ChoiceMenu({ group, icon, testId }: { group: FilterGroup; icon: ReactNode; testId: string }) {
  const current = group.options.find((o) => o.value === group.value);
  return (
    <Menu.Root positioning={{ placement: "bottom-start" }}>
      <Menu.Trigger asChild>
        <Button size="sm" variant="outline" hideBelow="md" aria-label={`${group.name}: ${current?.label ?? ""}`} data-testid={testId}>
          {icon}
          {current?.label ?? group.name}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" maxH="80" overflowY="auto">
            <Menu.RadioItemGroup value={group.value} onValueChange={({ value }) => group.onChange(value)}>
              {group.options.map((o) => (
                <Menu.RadioItem key={o.value} value={o.value}>
                  {o.label}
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

export interface Chip {
  key: string;
  label: string;
  onRemove(): void;
}

// FilterChips show the filters on, each removable, with "Hapus semua" (md+).
export function FilterChips({ chips, onClear }: { chips: readonly Chip[]; onClear(): void }) {
  const { t } = useTranslation();
  if (chips.length === 0) return null;
  return (
    <HStack gap="2" mb="3" wrap="wrap" hideBelow="md" data-testid="filter-chips">
      {chips.map((c) => (
        <Tag.Root key={c.key} size="lg" colorPalette="brand" variant="subtle" rounded="md">
          <Tag.Label>{c.label}</Tag.Label>
          <Tag.EndElement>
            <Tag.CloseTrigger aria-label={t(`${K}chipRemove`, { name: c.label })} onClick={c.onRemove} />
          </Tag.EndElement>
        </Tag.Root>
      ))}
      <Button size="xs" variant="ghost" color="ink.muted" onClick={onClear}>
        {t(`${K}clearAll`)}
      </Button>
    </HStack>
  );
}

// SheetChoices: a pick-one row of 44 px chips inside the phone filter sheet.
function SheetChoices({ options, value, onChange }: { options: readonly FilterOption[]; value: string; onChange(v: string): void }) {
  return (
    <Flex gap="2" wrap="wrap">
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

// PhoneFilters is the phone toolbar's one filter button and its sheet; from
// md on it shows nothing (the menus and chips show instead).
export function PhoneFilters({
  groups,
  count,
  onReset,
  actions,
  children,
}: {
  groups: readonly FilterGroup[];
  count: number;
  onReset(): void;
  // actions: the desktop "..." items (Ekspor CSV), at the sheet's end.
  actions?: readonly DataTableFilterSheetAction[];
  // children: more sections after the groups (the shared period part).
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  if (groups.length === 0 && !children) return null;
  return (
    <DataTable.FilterSheet count={count} onReset={onReset} sort={false} actions={actions}>
      {groups.map((g) => (
        <DataTable.FilterSheetSection key={g.name} title={g.name}>
          <SheetChoices
            options={g.noAny ? g.options : [{ value: "", label: t(`${K}filterAny`) }, ...g.options]}
            value={g.value}
            onChange={(v) => g.onChange(v || null)}
          />
        </DataTable.FilterSheetSection>
      ))}
      {children}
    </DataTable.FilterSheet>
  );
}

// ExportMenu is a list toolbar's "..." on the right (md and up; kit
// guidelines section 6) holding Ekspor CSV; phones get the same item at the
// end of the filter sheet.
export function ExportMenu({ onExport, label, exportLabel }: { onExport(): void; label: string; exportLabel: string }) {
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton size="sm" variant="outline" color="brand.fg" hideBelow="md" aria-label={label} data-testid="table-menu">
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44">
            <Menu.Item value="export" onSelect={onExport}>
              <icons.download />
              {exportLabel}
            </Menu.Item>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
