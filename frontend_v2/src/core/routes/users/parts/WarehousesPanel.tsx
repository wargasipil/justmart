import { Badge, Button, chakra, HStack, IconButton, Menu, Portal, Stack } from "@chakra-ui/react";
import { type Column, confirm, DataTable, DetailPage, EmptyState, icons, SanSkeleton } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { PlusIcon, StarIcon, WarehouseIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { User } from "@gen/user_iface/v1/users_pb";

import { QueryArea } from "../../../app/QueryArea";
import { useRevokeWarehouse, useSetDefaultWarehouse, type useUserWarehouses } from "../queries";
import { nameOf } from "../words";
import { GrantDialog } from "./GrantDialog";

type Row = NonNullable<ReturnType<typeof useUserWarehouses>["data"]>["rows"][number];

// WarehousesPanel is the "Gudang" tab (the kit example's branch): the
// warehouses the person may work in, the default one (selected when they
// sign in) marked. The owner grants access, makes another one the default, or
// revokes access — never on the default one (move the default first), as the
// old frontend's warehouse page.
export function WarehousesPanel({ u, query }: { u: User; query: ReturnType<typeof useUserWarehouses> }) {
  const { t } = useTranslation();
  const [granting, setGranting] = useState(false);
  const revoke = useRevokeWarehouse();
  const setDefault = useSetDefaultWarehouse();
  const name = nameOf(u);

  const onRevoke = async (r: Row) => {
    const label = r.warehouse?.name ?? "—";
    const ok = await confirm({
      title: t("v2.users.wh.revokeTitle", { warehouse: label, name }),
      description: t("v2.users.wh.revokeText"),
      confirmLabel: t("warehouses.revokeAccess"),
      destructive: true,
      onConfirm: async () => {
        await revoke.mutateAsync({ userId: u.id, warehouseId: r.membership.warehouseId });
      },
    });
    if (ok) notify(t("v2.users.wh.revoked", { warehouse: label }), "success");
  };
  const onDefault = async (r: Row) => {
    // a failure is toasted by the query client
    if (!(await setDefault.mutateAsync({ userId: u.id, warehouseId: r.membership.warehouseId }).catch(() => null))) return;
    notify(t("v2.users.wh.defaultDone", { warehouse: r.warehouse?.name ?? "—", name }), "success");
  };

  const columns: Column<Row, "name" | "default" | "actions">[] = [
    {
      key: "name",
      header: t("warehouses.name"),
      value: (r) => r.warehouse?.name ?? "",
      cell: (r) => (
        <Stack as="span" gap="0">
          <chakra.span color="ink" fontWeight="medium">
            {r.warehouse?.name ?? "—"}
          </chakra.span>
          <chakra.span textStyle="xs" color="ink.muted">
            {r.warehouse?.code}
          </chakra.span>
        </Stack>
      ),
      card: "title",
    },
    {
      key: "default",
      header: t("v2.users.wh.col.default"),
      value: (r) => (r.membership.isDefault ? 1 : 0),
      cell: (r) => (
        <HStack gap="1">
          {r.membership.isDefault && (
            <Badge colorPalette="brand" variant="subtle">
              {t("warehouses.defaultForUser")}
            </Badge>
          )}
          {r.warehouse && !r.warehouse.active && <Badge variant="subtle">{t("common.archived")}</Badge>}
        </HStack>
      ),
      card: "badge",
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      width: "3rem",
      card: "badge",
      cell: (r) =>
        r.membership.isDefault ? null : (
          <Menu.Root positioning={{ placement: "bottom-end" }}>
            <Menu.Trigger asChild>
              <IconButton variant="ghost" size="sm" color="brand.fg" aria-label={t("v2.users.wh.menu", { warehouse: r.warehouse?.name ?? "" })}>
                <icons.more />
              </IconButton>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="48">
                  <Menu.Item value="default" onSelect={() => void onDefault(r)}>
                    <StarIcon />
                    {t("v2.users.wh.makeDefault")}
                  </Menu.Item>
                  <Menu.Separator />
                  <Menu.Item value="revoke" color="red.fg" onSelect={() => void onRevoke(r)}>
                    <XIcon />
                    {t("warehouses.revokeAccess")}
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        ),
    },
  ];

  return (
    <DetailPage.Panel value="warehouses">
      <HStack justify="space-between" mb="3" gap="3" wrap="wrap">
        <chakra.p color="ink.muted">{t("v2.users.wh.lead", { name })}</chakra.p>
        <Button size="sm" variant="outline" onClick={() => setGranting(true)}>
          <PlusIcon />
          {t("v2.users.wh.grant")}
        </Button>
      </HStack>
      <QueryArea query={query} skeleton={<SanSkeleton shape="line" lines={3} />}>
        {(data) => (
          <DataTable.Root<Row, "name" | "default" | "actions">
            rows={data.rows}
            columns={columns}
            rowKey={(r) => r.membership.warehouseId}
            defaultSort={{ key: "default", desc: true }}
            label={t("v2.users.tab.warehouses")}
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <WarehouseIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t("v2.users.wh.empty")}</EmptyState.Title>
                  <EmptyState.Description>{t("v2.users.wh.emptyHint", { name })}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
            <DataTable.Pagination />
          </DataTable.Root>
        )}
      </QueryArea>
      <GrantDialog
        open={granting}
        onClose={() => setGranting(false)}
        user={u}
        granted={new Set(query.data?.rows.map((r) => r.membership.warehouseId) ?? [])}
      />
    </DetailPage.Panel>
  );
}
