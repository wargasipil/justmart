import { Badge, Button, chakra, Heading, HStack, IconButton, Menu, Portal, Stack } from "@chakra-ui/react";
import { type Column, confirm, DataTable, EmptyState, icons } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { StarIcon, UserPlusIcon, UsersIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import type { Warehouse, WarehouseUser } from "@gen/warehouse_iface/v1/warehouse_pb";

import { QueryArea } from "../../../app/QueryArea";
import { serverFieldError } from "../../../lib/formErrors";
import { TableSkeleton } from "../../suppliers/parts/Skeletons";
import { useRevokeAccess, useSetUserDefault, useWarehouseUsers } from "../queries";
import { GrantDialog } from "./GrantDialog";

const k = "v2.warehouses.users.";
const nameOf = (u: WarehouseUser) => u.name || u.email;
// WarehouseUser.role is the role's name ("OWNER", ...); dashboard.roles.* keys.
const roleKeyOf = (role: string) =>
  ({ OWNER: "owner", PHARMACIST: "pharmacist", APOTEKER: "apoteker", CASHIER: "cashier", WAITER: "waiter", KITCHEN: "kitchen" })[role.replace(/^ROLE_/, "")] ?? "unknown";

// UsersCard lists who may work in this warehouse (ListWarehouseUsers, OWNER):
// name, role, whether it is their default. The owner gives access (GrantDialog),
// makes it someone's default, or revokes access, never on their default (move
// the default first, as the users screen does).
export function UsersCard({ w }: { w: Warehouse }) {
  const { t } = useTranslation();
  const q = useWarehouseUsers(w.id);
  const revoke = useRevokeAccess();
  const setDefault = useSetUserDefault();
  const [granting, setGranting] = useState(false);

  const onRevoke = async (u: WarehouseUser) => {
    const ok = await confirm({
      title: t(`${k}revokeTitle`, { user: nameOf(u), name: w.name }),
      description: t(`${k}revokeText`),
      confirmLabel: t(`${k}revoke`),
      cancelLabel: t("common.cancel"),
      destructive: true,
      onConfirm: async () => {
        try {
          await revoke.mutateAsync({ userId: u.userId, warehouseId: w.id });
        } catch (err) {
          throw new Error(serverFieldError(err).message);
        }
      },
    });
    if (ok) notify(t(`${k}revoked`, { user: nameOf(u) }), "success");
  };
  const onDefault = async (u: WarehouseUser) => {
    if (!(await setDefault.mutateAsync({ userId: u.userId, warehouseId: w.id }).catch(() => null))) return;
    notify(t(`${k}defaultDone`, { name: w.name, user: nameOf(u) }), "success");
  };

  const columns: Column<WarehouseUser, "name" | "role" | "default" | "actions">[] = [
    {
      key: "name",
      header: t(`${k}col.name`),
      sortable: false,
      cell: (u) => (
        <Stack as="span" gap="0" minW="0">
          <chakra.span color="ink" fontWeight="medium" truncate>
            {nameOf(u)}
          </chakra.span>
          <chakra.span textStyle="xs" color="ink.muted" truncate>
            {u.email}
          </chakra.span>
        </Stack>
      ),
      card: "title",
    },
    { key: "role", header: t(`${k}col.role`), sortable: false, cell: (u) => t(`dashboard.roles.${roleKeyOf(u.role)}`), card: "meta" },
    {
      key: "default",
      header: t(`${k}col.default`),
      sortable: false,
      cell: (u) => (
        <HStack gap="1">
          {u.isDefault && (
            <Badge colorPalette="brand" variant="subtle">
              {t(`${k}isDefault`)}
            </Badge>
          )}
          {!u.userActive && <Badge variant="subtle">{t(`${k}inactive`)}</Badge>}
        </HStack>
      ),
      card: "badge",
    },
    {
      key: "actions",
      header: "",
      sortable: false,
      width: "3rem",
      cell: (u) =>
        u.isDefault ? null : (
          <Menu.Root positioning={{ placement: "bottom-end" }}>
            <Menu.Trigger asChild>
              <IconButton variant="ghost" size="sm" color="brand.fg" aria-label={nameOf(u)} onClick={(e) => e.stopPropagation()}>
                <icons.more />
              </IconButton>
            </Menu.Trigger>
            <Portal>
              <Menu.Positioner>
                <Menu.Content minW="52">
                  <Menu.Item value="default" onSelect={() => onDefault(u)}>
                    <StarIcon />
                    {t(`${k}makeDefault`)}
                  </Menu.Item>
                  <Menu.Separator />
                  <Menu.Item value="revoke" color="red.fg" onSelect={() => onRevoke(u)}>
                    <XIcon />
                    {t(`${k}revoke`)}
                  </Menu.Item>
                </Menu.Content>
              </Menu.Positioner>
            </Portal>
          </Menu.Root>
        ),
      card: "action",
    },
  ];

  return (
    <chakra.section mt="6" aria-label={t(`${k}title`)} data-testid="warehouse-users">
      <HStack justify="space-between" mb="2" gap="2" wrap="wrap">
        <Heading as="h3" textStyle="md" fontWeight="semibold">
          {t(`${k}title`)}
          {q.data && (
            <chakra.span ms="2" textStyle="sm" color="ink.muted" fontWeight="normal">
              {t(`${k}count`, { n: q.data.length })}
            </chakra.span>
          )}
        </Heading>
        {w.active && (
          <Button size="sm" variant="outline" onClick={() => setGranting(true)}>
            <UserPlusIcon />
            {t(`${k}add`)}
          </Button>
        )}
      </HStack>
      <QueryArea query={q} skeleton={<TableSkeleton rows={3} picture={false} />}>
        {(users) => (
          <DataTable.Root rows={users} columns={columns} rowKey={(u) => u.userId} label={t(`${k}title`)} size="sm">
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <UsersIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t(`${k}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${k}emptyHint`)}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          </DataTable.Root>
        )}
      </QueryArea>
      <GrantDialog open={granting} onOpenChange={({ open }) => setGranting(open)} w={w} has={(q.data ?? []).map((u) => u.userId)} />
    </chakra.section>
  );
}
