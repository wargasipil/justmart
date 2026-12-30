import { chakra, createListCollection, Select, useFieldContext } from "@chakra-ui/react";
import { type ComponentProps, type ReactNode, useMemo, useState } from "react";

// ChoiceItem is one choice of a ChoiceSelect. An empty value is allowed (the
// "all" / "none" choice the native selects had as <option value="">). Items
// with the same `group` that follow each other are shown under that heading
// (the native <optgroup>).
export interface ChoiceItem {
  value: string;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
  group?: string;
  /** What the closed field shows once this item is chosen, when it differs
   * from the menu text (a sub-category reads "Antibiotik" under its group's
   * heading but "Obat keras › Antibiotik" in the field). */
  selectedLabel?: string;
}

type RootStyle = Omit<
  ComponentProps<typeof Select.Root>,
  "collection" | "value" | "defaultValue" | "onValueChange" | "onChange" | "children" | "size" | "disabled" | "name" | "positioning" | "id"
>;

export interface ChoiceSelectProps extends RootStyle {
  items: readonly ChoiceItem[];
  /** Controlled value; "" is the empty choice. */
  value?: string;
  /** Uncontrolled start value (forms read through `name`). */
  defaultValue?: string;
  onChange?(value: string): void;
  /** Posted with the form as a hidden input carrying the real value. */
  name?: string;
  placeholder?: string;
  size?: "xs" | "sm" | "md" | "lg";
  disabled?: boolean;
  /** Accessible name when no Field label names it. */
  ariaLabel?: string;
  /** data-testid on the root; the trigger gets `<testId>-trigger`. */
  testId?: string;
  /** Id of the trigger, for a <label htmlFor> outside a Field. */
  id?: string;
  /** Menu as wide as the trigger (default). Off for a narrow trigger whose
   * choices are longer (a unit picker in a table row). */
  sameWidth?: boolean;
}

// The empty value cannot be a list value (Ark treats "" as nothing chosen), so
// it travels under this key inside the Select and is turned back at the edges.
const EMPTY = "\u0000empty";
const inner = (v: string) => (v === "" ? EMPTY : v);
const outer = (v: string) => (v === EMPTY ? "" : v);

interface Run {
  group?: string;
  items: ChoiceItem[];
}

function runsOf(items: readonly ChoiceItem[]): Run[] {
  const runs: Run[] = [];
  for (const it of items) {
    const last = runs[runs.length - 1];
    if (last && last.group === it.group) last.items.push(it);
    else runs.push({ group: it.group, items: [it] });
  }
  return runs;
}

// ids wires the Select to its Field. Ark's default points the Field's control
// id at the hidden <select>, which breaks (and crashes) when the Field also
// holds an input (an amount + its unit): the hidden select keeps its own id
// here. A select with its own aria-label names itself (it is the unit beside
// an input); otherwise the Field's label names the trigger, and the trigger
// takes the Field's control id so <label for> focuses it.
function ids(fieldIds: { label: string; control: string } | undefined, id: string | undefined, named: boolean) {
  if (named || !fieldIds) return id ? { trigger: id } : {};
  return { label: fieldIds.label, trigger: id ?? fieldIds.control };
}

// ChoiceSelect is the app's one plain select: Chakra's Select over a list of
// {value, label} choices, in place of the browser's native <select>. Inside a
// Field.Root it takes the field's label and invalid state. The menu opens in
// place (no Portal) so it works above dialogs; long lists scroll in the menu.
// Rich choices (icons, two-line rows) keep their own Select (WarehouseSelect,
// AccountSelect).
export function ChoiceSelect({
  items,
  value,
  defaultValue,
  onChange,
  name,
  placeholder,
  size,
  disabled,
  ariaLabel,
  testId,
  id,
  sameWidth = true,
  ...root
}: ChoiceSelectProps) {
  const collection = useMemo(
    () =>
      createListCollection({
        items: [...items],
        itemToString: (i) => i.selectedLabel ?? i.label,
        itemToValue: (i) => inner(i.value),
        isItemDisabled: (i) => !!i.disabled,
      }),
    [items],
  );
  const field = useFieldContext();
  const [own, setOwn] = useState(defaultValue ?? "");
  const current = value ?? own;
  const known = items.some((i) => i.value === current);
  const runs = useMemo(() => runsOf(items), [items]);

  const option = (it: ChoiceItem) => (
    <Select.Item key={inner(it.value)} item={it}>
      <chakra.span display="flex" alignItems="center" gap="2" flex="1" minW="0">
        <Select.ItemText whiteSpace="normal">{it.label}</Select.ItemText>
        {it.hint != null && (
          <chakra.span ms="auto" textStyle="xs" color="fg.muted" whiteSpace="nowrap">
            {it.hint}
          </chakra.span>
        )}
      </chakra.span>
      <Select.ItemIndicator />
    </Select.Item>
  );

  return (
    <Select.Root
      collection={collection}
      value={known ? [inner(current)] : []}
      onValueChange={(d) => {
        const next = d.value[0];
        if (next === undefined) return;
        const v = outer(next);
        if (value === undefined) setOwn(v);
        onChange?.(v);
      }}
      size={size}
      // only when set: an undefined disabled would hide the Field's own
      {...(disabled !== undefined && { disabled })}
      positioning={{ sameWidth, fitViewport: true }}
      ids={ids(field?.ids, id, !!ariaLabel)}
      data-testid={testId}
      {...root}
    >
      <Select.HiddenSelect />
      {name && <input type="hidden" name={name} value={current} />}
      <Select.Control>
        <Select.Trigger aria-label={ariaLabel} data-testid={testId ? `${testId}-trigger` : undefined}>
          <Select.ValueText placeholder={placeholder ?? ""} />
        </Select.Trigger>
        <Select.IndicatorGroup>
          <Select.Indicator />
        </Select.IndicatorGroup>
      </Select.Control>
      <Select.Positioner>
        <Select.Content {...(!sameWidth && { minW: "var(--reference-width)", maxW: "calc(100vw - 2rem)" })}>
          {runs.map((r, i) =>
            r.group === undefined ? (
              r.items.map(option)
            ) : (
              <Select.ItemGroup key={`g${i}`}>
                <Select.ItemGroupLabel>{r.group}</Select.ItemGroupLabel>
                {r.items.map(option)}
              </Select.ItemGroup>
            ),
          )}
        </Select.Content>
      </Select.Positioner>
    </Select.Root>
  );
}
