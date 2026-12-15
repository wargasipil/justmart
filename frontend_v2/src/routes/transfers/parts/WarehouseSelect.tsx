import { chakra, createListCollection, Select } from "@chakra-ui/react";
import { StoreIcon, WarehouseIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

export interface WarehouseSelectProps {
  warehouses: readonly Warehouse[];
  value: string | null;
  onChange(id: string): void;
  placeholder: string;
  testId?: string;
}

// WarehouseMark is a warehouse as a flat icon on its soft square (the kit
// example's WarehouseIcon): the main one a shop, the others a store room.
export function WarehouseMark({ main, size = "md" }: { main: boolean; size?: "sm" | "md" }) {
  const Icon = main ? StoreIcon : WarehouseIcon;
  return (
    <chakra.span
      display="flex"
      alignItems="center"
      justifyContent="center"
      flexShrink={0}
      boxSize={size === "md" ? "9" : "7"}
      rounded="md"
      bg="brand.subtle"
      color="brand.fg"
      aria-hidden
    >
      <Icon size={size === "md" ? 18 : 15} />
    </chakra.span>
  );
}

// WarehouseSelect chooses From / To in the transfer form (the kit example's
// WarehouseSelect): each choice shows the icon, the name and its code. Inside
// a Field it takes the field's label and invalid state.
export function WarehouseSelect({ warehouses, value, onChange, placeholder, testId }: WarehouseSelectProps) {
  const { t } = useTranslation();
  const collection = useMemo(
    () => createListCollection({ items: [...warehouses], itemToString: (w) => w.name, itemToValue: (w) => w.id }),
    [warehouses],
  );
  const chosen = warehouses.find((w) => w.id === value);
  const line = (w: Warehouse) => (
    <chakra.span display="flex" alignItems="center" gap="2.5" w="full" minW="0">
      <WarehouseMark main={w.isDefault} size="sm" />
      <chakra.span fontWeight="medium" truncate flex="1" textAlign="start">
        {w.name}
      </chakra.span>
      <chakra.span textStyle="xs" color="ink.muted" whiteSpace="nowrap" fontFamily="mono">
        {w.isDefault ? `${w.code} · ${t("v2.warehouses.main")}` : w.code}
      </chakra.span>
    </chakra.span>
  );
  return (
    <Select.Root
      collection={collection}
      value={value ? [value] : []}
      onValueChange={(d) => d.value[0] && onChange(d.value[0])}
      positioning={{ sameWidth: true }}
      data-testid={testId}
    >
      <Select.HiddenSelect />
      <Select.Control>
        <Select.Trigger minH="11" pe="10">
          {chosen ? line(chosen) : <Select.ValueText placeholder={placeholder} />}
        </Select.Trigger>
        <Select.IndicatorGroup>
          <Select.Indicator />
        </Select.IndicatorGroup>
      </Select.Control>
      <Select.Positioner>
        <Select.Content>
          {warehouses.map((w) => (
            <Select.Item key={w.id} item={w} py="2" data-testid={testId ? `${testId}-${w.code}` : undefined}>
              {line(w)}
              <Select.ItemIndicator />
            </Select.Item>
          ))}
        </Select.Content>
      </Select.Positioner>
    </Select.Root>
  );
}
