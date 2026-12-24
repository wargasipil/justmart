import { Badge, Box, Button, chakra, Flex, HStack, Kbd, Menu, Portal, Stack, Text } from "@chakra-ui/react";
import { EmptyState } from "@wargasipil/san-ui-kit";
import { ChevronDownIcon, LogOutIcon, PrinterIcon, UserIcon, WarehouseIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Connector } from "@gen/connector_iface/v1/connector_pb";

import { AppIcon } from "../../../app/AppIcon";
import { decodePrinter, printerChoices } from "../../../lib/printer";
import { K } from "../words";

export interface WarehouseOption {
  id: string;
  name: string;
}

// WarehouseMenu: where this till sells from. Picking another empties the
// cart (stock is per warehouse); one warehouse = a plain badge.
export function WarehouseMenu({ warehouses, current, onPick }: { warehouses: readonly WarehouseOption[]; current: string; onPick(id: string): void }) {
  const { t } = useTranslation();
  const name = warehouses.find((w) => w.id === current)?.name ?? "—";
  if (warehouses.length <= 1)
    return (
      <Badge variant="subtle" colorPalette="brand" size="lg" rounded="full" data-testid="pos-warehouse">
        <WarehouseIcon />
        {name}
      </Badge>
    );
  return (
    <Menu.Root positioning={{ placement: "bottom-start" }}>
      <Menu.Trigger asChild>
        <Button size="xs" variant="subtle" colorPalette="brand" rounded="full" aria-label={t(`${K}warehouseOf`, { name })} data-testid="pos-warehouse">
          <WarehouseIcon />
          {name}
          <ChevronDownIcon />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="48">
            <Menu.RadioItemGroup value={current} onValueChange={({ value }) => onPick(value)}>
              {warehouses.map((w) => (
                <Menu.RadioItem key={w.id} value={w.id}>
                  {w.name}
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

// PrinterMenu: the receipt printer of this till (connector mode), shown when
// a connector has a printer or this PC already has a pick; "Otomatis" lets the
// server pick. The PC's own pick stays listed (marked "tidak tersambung")
// while its computer or printer is offline: it is never dropped for it.
export function PrinterMenu({
  connectors,
  value,
  deviceName = "",
  compact = false,
  onPick,
}: {
  connectors: readonly Connector[];
  value: string;
  /** The picked device's remembered name (for an offline pick). */
  deviceName?: string;
  /** Phone top bar: the printer icon only (plus the offline mark). */
  compact?: boolean;
  onPick(v: string, deviceName: string): void;
}) {
  const { t } = useTranslation();
  const choices = printerChoices(connectors, value, deviceName);
  if (choices.length === 0) return null;
  const { printerName } = decodePrinter(value);
  const offline = choices.some((c) => c.offline);
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <Button
          size={compact ? "lg" : "xs"}
          variant={compact ? "outline" : "ghost"}
          colorPalette={offline ? "orange" : undefined}
          aria-label={t(`${K}printer`)}
          title={offline ? t(`${K}printerOfflineHint`) : undefined}
          data-testid="pos-printer"
          data-offline={offline || undefined}
        >
          <PrinterIcon />
          {!compact && (printerName || t(`${K}printerAuto`))}
          {offline && (
            <Badge size="sm" variant="subtle" colorPalette="orange" data-testid="pos-printer-offline">
              {compact ? "!" : t(`${K}printerOffline`)}
            </Badge>
          )}
          {!compact && <ChevronDownIcon />}
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="56" maxW={compact ? "calc(100vw - 16px)" : "sm"}>
            <Menu.RadioItemGroup
              value={value || "auto"}
              onValueChange={({ value: v }) => {
                if (v === "auto") return onPick("", "");
                onPick(v, choices.find((c) => c.value === v)?.deviceName ?? "");
              }}
            >
              <Menu.RadioItem value="auto">
                {t(`${K}printerAuto`)}
                <Menu.ItemIndicator />
              </Menu.RadioItem>
              {choices.map((c) => (
                <Menu.RadioItem key={c.value} value={c.value} data-offline={c.offline || undefined}>
                  {c.printerName}
                  <Text as="span" color="ink.muted" textStyle="xs" ms="2">
                    {c.deviceName}
                  </Text>
                  {c.offline && (
                    <Badge size="sm" variant="subtle" colorPalette="orange" ms="2">
                      {t(`${K}printerOffline`)}
                    </Badge>
                  )}
                  <Menu.ItemIndicator />
                </Menu.RadioItem>
              ))}
            </Menu.RadioItemGroup>
            {offline && (
              <Text px="2" py="1.5" textStyle="xs" color="orange.fg" data-testid="pos-printer-offline-hint">
                {t(`${K}printerOfflineHint`)}
              </Text>
            )}
            <Text px="2" py="1.5" textStyle="xs" color="ink.muted">
              {t(`${K}printerThisPc`)}
            </Text>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

export interface CashierBarProps {
  warehouse: ReactNode;
  // The drawer chip (Buka / Tutup kasir, card R4).
  shift?: ReactNode;
  printer: ReactNode;
  user: string;
  today: string | null;
  // The "?" that opens the Kasir's page of the user manual.
  help?: ReactNode;
  onExit(): void;
}

// CashierBar is the slim bar of the full-screen cashier on desktop (no
// sidebar): the app icon and "Kasir", the warehouse, the printer, who is at
// the till, today's takings in green and Keluar kasir.
export function CashierBar({ warehouse, shift, printer, user, today, help, onExit }: CashierBarProps) {
  const { t } = useTranslation();
  return (
    <Flex as="header" align="center" gap="3" px="4" h="14" bg="surface" borderBottomWidth="1px" borderColor="border" flexShrink={0}>
      <AppIcon />
      <Text as="h1" fontWeight="bold" textStyle="lg">
        {t(`${K}title`)}
      </Text>
      {warehouse}
      {shift}
      <Badge variant="subtle" colorPalette="gray" size="lg" rounded="full">
        <UserIcon />
        {user}
      </Badge>
      <HStack ms="auto" gap="3">
        {help}
        {printer}
        {today && (
          <Badge variant="subtle" colorPalette="green" size="lg" rounded="full" data-testid="pos-today">
            {today}
          </Badge>
        )}
        <Button size="sm" variant="outline" onClick={onExit} data-testid="pos-exit">
          <LogOutIcon />
          {t(`${K}exit`)}
          <Kbd size="sm">Esc</Kbd>
        </Button>
      </HStack>
    </Flex>
  );
}

const KEYS = [
  { key: "F2", label: "key.search" },
  { key: "F4", label: "key.customer" },
  { key: "F5", label: "key.rx", pharmacy: true },
  { key: "F8", label: "key.finish" },
  { key: "Esc", label: "key.back" },
] as const;

// KeyHints: the keyboard keys at the bottom of the search side.
export function KeyHints({ pharmacy }: { pharmacy: boolean }) {
  const { t } = useTranslation();
  return (
    <chakra.ul display="flex" gap="4" flexWrap="wrap" aria-label={t(`${K}keys`)} data-testid="pos-keys">
      {KEYS.filter((k) => !("pharmacy" in k) || pharmacy).map((k) => (
        <HStack as="li" key={k.key} gap="1.5">
          <Kbd size="sm">{k.key}</Kbd>
          <Text textStyle="xs" color="ink.muted">
            {t(`${K}${k.label}`)}
          </Text>
        </HStack>
      ))}
    </chakra.ul>
  );
}

// WarehouseGate: a user with several warehouses and none chosen on this
// device picks where the till sells from before the cashier opens.
export function WarehouseGate({ warehouses, onPick, onExit }: { warehouses: readonly WarehouseOption[]; onPick(id: string): void; onExit(): void }) {
  const { t } = useTranslation();
  return (
    <Box minH="100dvh" bg="page" px="4" py="16">
      <Box maxW="md" mx="auto" bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p="6" data-testid="pos-gate">
        <EmptyState.Root size="sm">
          <EmptyState.Indicator>
            <WarehouseIcon />
          </EmptyState.Indicator>
          <EmptyState.Title>{t(`${K}gateTitle`)}</EmptyState.Title>
          <EmptyState.Description>{t(`${K}gateText`)}</EmptyState.Description>
        </EmptyState.Root>
        <Stack gap="2" mt="4">
          {warehouses.map((w) => (
            <Button key={w.id} variant="outline" justifyContent="start" onClick={() => onPick(w.id)}>
              <WarehouseIcon />
              {w.name}
            </Button>
          ))}
          <Button variant="ghost" onClick={onExit}>
            <LogOutIcon />
            {t(`${K}exit`)}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
