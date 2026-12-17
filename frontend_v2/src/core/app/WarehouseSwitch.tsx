import { Button, chakra, Menu, Portal } from "@chakra-ui/react";
import { notify } from "@wargasipil/san-ui-kit";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDownIcon, WarehouseIcon } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { activeWarehouseId, resolveActive, setActiveWarehouse, useActiveWarehouse } from "../lib/warehouse";
import { useMyWarehouses } from "../routes/stock/queries";

// useSessionWarehouse is the warehouse this session works in, kept valid: once
// the user's warehouses load, a missing or no-longer-allowed choice becomes
// the user's default (else the first). The shell and the cashier both mount
// it, so the till opens in the default warehouse too.
export function useSessionWarehouse() {
  const qc = useQueryClient();
  const q = useMyWarehouses();
  const list = q.data;
  const active = useActiveWarehouse();
  useEffect(() => {
    if (!list || list.length === 0) return;
    const picked = activeWarehouseId();
    const next = resolveActive(list, picked || null);
    if (next === picked) return;
    setActiveWarehouse(next);
    // Reads already made for a warehouse the user no longer has are stale.
    if (picked) void qc.invalidateQueries();
  }, [list, qc]);
  return { list: list ?? [], active, loaded: !!list };
}

// SessionWarehouse keeps the session's warehouse valid on screens that show
// no switcher. Renders nothing.
export function SessionWarehouse() {
  useSessionWarehouse();
  return null;
}

// WarehouseSwitch is the top bar's active-warehouse chip (the old TopBar's
// "MAIN · Gudang Utama ▾"), shown to users with more than one warehouse: the
// code on phones, code and name on desktop. Picking another changes the
// warehouse for this session only (every stock read, the bell, the dashboard
// refetch); the default warehouse stays what Profil says.
export function WarehouseSwitch() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { list, active } = useSessionWarehouse();
  if (list.length <= 1) return null;
  const current = list.find((w) => w.id === active);
  const name = current?.name ?? "—";
  const pick = (id: string) => {
    if (id === active) return;
    setActiveWarehouse(id);
    void qc.invalidateQueries();
    notify(t("v2.warehouse.switched", { name: list.find((w) => w.id === id)?.name ?? "" }), "success");
  };
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <Button
          size="sm"
          variant="subtle"
          colorPalette="brand"
          rounded="full"
          minW="0"
          maxW={{ base: "7.5rem", md: "16rem" }}
          px={{ base: "2.5", md: "3" }}
          // phones: after the bell (the bell stays next to the app's edge, as
          // the kit's phone top bar puts it); desktop: before it.
          order={{ base: 1, md: 0 }}
          aria-label={t("v2.warehouse.label", { name })}
          data-testid="warehouse-switch"
        >
          <WarehouseIcon aria-hidden="true" />
          <chakra.span truncate>
            {current?.code || name}
            <chakra.span display={{ base: "none", md: "inline" }}>{current?.code ? ` · ${name}` : ""}</chakra.span>
          </chakra.span>
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="60" maxH="80vh" overflowY="auto" data-testid="warehouse-switch-menu">
            <Menu.ItemGroup>
              <Menu.ItemGroupLabel>{t("v2.warehouse.title")}</Menu.ItemGroupLabel>
              <Menu.RadioItemGroup value={active} onValueChange={({ value }) => pick(value)}>
                {list.map((w) => (
                  <Menu.RadioItem key={w.id} value={w.id}>
                    <chakra.span flex="1" minW="0" truncate>
                      {w.code ? `${w.code} · ${w.name}` : w.name}
                    </chakra.span>
                    <Menu.ItemIndicator />
                  </Menu.RadioItem>
                ))}
              </Menu.RadioItemGroup>
            </Menu.ItemGroup>
            <chakra.p px="2" py="1.5" textStyle="xs" color="ink.muted" maxW="64">
              {t("v2.warehouse.hint")}
            </chakra.p>
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}
