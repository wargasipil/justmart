import { Button, Flex, Menu, Portal } from "@chakra-ui/react";
import { DataTable, DateRangePicker, fromIsoDate, toDateValue, type Ymd } from "@wargasipil/san-ui-kit";
import { CalendarIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { appLang } from "../../lib/i18n";
import { CUSTOM, type DayRange, dayRange, rangeText } from "../../lib/period";

// The find-by-date control every list shares (Pesanan, Restok, Mutasi stok,
// Batch). Desktop: one toolbar button naming the period ("Bulan ini",
// "1–30 Nov 2026", "Diterima · Bulan ini") whose menu holds the page's quick
// choices and "Pilih tanggal…", which opens the kit's DateRangePicker beside
// it. Phones: a filter-sheet section with the same choices as chips and the
// range picker under them (it opens its own sheet). A page with more than
// one date to filter on passes `field` (Dibuat / Diterima, Diterima /
// Kedaluwarsa): a choice at the top of the same menu, never a second button.

export interface PeriodChoice {
  value: string;
  label: string;
}

export interface PeriodField {
  label: string;
  options: readonly PeriodChoice[];
  value: string;
  onChange(value: string): void;
}

export interface PeriodPickerProps {
  // label names the control ("Periode").
  label: string;
  // presets are the page's quick choices; value is one of them or CUSTOM.
  presets: readonly PeriodChoice[];
  value: string;
  // range is the custom range (shown when value is CUSTOM).
  range: DayRange | null;
  onPreset(value: string): void;
  onRange(range: DayRange): void;
  field?: PeriodField;
  // max is the last day that can be picked (today for things that happened;
  // none for expiry dates).
  max?: Ymd | null;
  // offValue: the preset meaning "no date filter" ("Semua tanggal"); its
  // button reads without the field in front.
  offValue?: string;
  testId?: string;
}

function usePeriodLabel({ presets, value, range, field, offValue }: PeriodPickerProps): string {
  const { t, i18n } = useTranslation();
  const lang = appLang(i18n.language);
  const main =
    value === CUSTOM && range ? rangeText(range, lang) : (presets.find((p) => p.value === value)?.label ?? t("v2.period.custom"));
  const f = value === offValue ? undefined : field?.options.find((o) => o.value === field.value);
  return f ? `${f.label} · ${main}` : main;
}

function RangeField({
  range,
  max,
  onRange,
  open,
  onClose,
  testId,
  w,
}: {
  range: DayRange | null;
  max?: Ymd | null;
  onRange(r: DayRange): void;
  open?: boolean;
  onClose?(): void;
  testId: string;
  w?: string;
}) {
  const { t } = useTranslation();
  // The picker may hold on to the callback it opened with; always call the
  // newest one, so a choice made just before (which date) is not lost.
  const latest = useRef(onRange);
  latest.current = onRange;
  return (
    <DateRangePicker
      label={t("v2.period.pick")}
      value={range ? [toDateValue(range.from), toDateValue(range.to)] : null}
      onValueChange={({ iso }) => {
        if (!iso) return;
        const [a, b] = iso.map(fromIsoDate);
        if (a && b) latest.current(dayRange(a, b));
      }}
      max={max ? toDateValue(max) : undefined}
      presets={[]}
      defaultOpen={open}
      onOpenChange={({ open: o }) => !o && onClose?.()}
      css={w ? { width: w } : undefined}
      data-testid={testId}
    />
  );
}

// PeriodMenu is the desktop toolbar button (md and up).
export function PeriodMenu(props: PeriodPickerProps) {
  const { t } = useTranslation();
  const { presets, value, range, onPreset, onRange, field, max, testId = "period" } = props;
  const [picking, setPicking] = useState(false);
  const text = usePeriodLabel(props);
  return (
    <>
      <Menu.Root positioning={{ placement: "bottom-start" }}>
        <Menu.Trigger asChild>
          <Button size="sm" variant="outline" hideBelow="md" aria-label={`${props.label}: ${text}`} data-testid={testId}>
            <CalendarIcon />
            {text}
            <ChevronDownIcon />
          </Button>
        </Menu.Trigger>
        <Portal>
          <Menu.Positioner>
            <Menu.Content minW="52">
              {field && (
                <>
                  <Menu.ItemGroup>
                    <Menu.ItemGroupLabel>{field.label}</Menu.ItemGroupLabel>
                    <Menu.RadioItemGroup value={field.value} onValueChange={({ value: v }) => field.onChange(v)}>
                      {field.options.map((o) => (
                        <Menu.RadioItem key={o.value} value={o.value} closeOnSelect={false} data-testid={`${testId}-field-${o.value}`}>
                          {o.label}
                          <Menu.ItemIndicator />
                        </Menu.RadioItem>
                      ))}
                    </Menu.RadioItemGroup>
                  </Menu.ItemGroup>
                  <Menu.Separator />
                </>
              )}
              <Menu.ItemGroup>
                {field && <Menu.ItemGroupLabel>{props.label}</Menu.ItemGroupLabel>}
                <Menu.RadioItemGroup
                  value={value}
                  onValueChange={({ value: v }) => {
                    if (v === CUSTOM) setPicking(true);
                    else onPreset(v);
                  }}
                >
                  {presets.map((p) => (
                    <Menu.RadioItem key={p.value} value={p.value} data-testid={`${testId}-${p.value}`}>
                      {p.label}
                      <Menu.ItemIndicator />
                    </Menu.RadioItem>
                  ))}
                  <Menu.RadioItem value={CUSTOM} data-testid={`${testId}-${CUSTOM}`}>
                    {t("v2.period.pickDots")}
                    <Menu.ItemIndicator />
                  </Menu.RadioItem>
                </Menu.RadioItemGroup>
              </Menu.ItemGroup>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
      {picking && (
        <RangeField
          range={value === CUSTOM ? range : null}
          max={max}
          open
          onRange={(r) => {
            onRange(r);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          testId={`${testId}-range`}
          w="15rem"
        />
      )}
    </>
  );
}

function Chips({ options, value, onChange, testId }: { options: readonly PeriodChoice[]; value: string; onChange(v: string): void; testId: string }) {
  return (
    <Flex gap="2" wrap="wrap">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Button
            key={o.value}
            minH="11"
            size="sm"
            rounded="full"
            variant={on ? "subtle" : "outline"}
            colorPalette={on ? "brand" : "gray"}
            aria-pressed={on}
            onClick={() => onChange(o.value)}
            data-testid={`${testId}-${o.value}`}
          >
            {on && <CheckIcon />}
            {o.label}
          </Button>
        );
      })}
    </Flex>
  );
}

// PeriodSheetSections are the phone filter sheet's period part: which date
// (when the page has two), the quick choices as chips, then "Pilih tanggal"
// with the range picker. Put them inside a DataTable.FilterSheet.
export function PeriodSheetSections(props: PeriodPickerProps) {
  const { t } = useTranslation();
  const { presets, value, range, onPreset, onRange, field, max, testId = "sheet-period" } = props;
  return (
    <>
      {field && (
        <DataTable.FilterSheetSection title={field.label}>
          <Chips options={field.options} value={field.value} onChange={field.onChange} testId={`${testId}-field`} />
        </DataTable.FilterSheetSection>
      )}
      <DataTable.FilterSheetSection title={props.label}>
        <Chips options={presets} value={value} onChange={onPreset} testId={testId} />
      </DataTable.FilterSheetSection>
      <DataTable.FilterSheetSection title={t("v2.period.pick")}>
        <RangeField range={value === CUSTOM ? range : null} max={max} onRange={onRange} testId={`${testId}-range`} />
      </DataTable.FilterSheetSection>
    </>
  );
}
