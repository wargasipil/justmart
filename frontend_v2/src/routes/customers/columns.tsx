import { chakra, IconButton, Menu, Portal, Stack } from "@chakra-ui/react";
import { type Column, icons, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { ArchiveIcon, ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { Customer } from "@gen/customer_iface/v1/customer_pb";

import { dayText, unixDay, useLang } from "../suppliers/format";
import { Initials } from "../suppliers/parts/NameCell";

export interface RowActions {
  open(c: Customer): void;
  edit(c: Customer): void;
  archive(c: Customer): void;
}

export const archivedBadge = (t: TFunction) => <StatusBadge status="skipped" size="sm" label={t("common.archived")} />;

// PersonCell leads a customer's row and card: the initials, the name and the
// small lines under it (the phone first).
function PersonCell({ c, lines, size = "sm" }: { c: Customer; lines: readonly ReactNode[]; size?: "sm" | "md" }) {
  return (
    <chakra.span display="flex" alignItems="center" gap="3" minW="0">
      <Initials name={c.name} size={size} />
      <Stack as="span" gap="0" minW="0">
        <chakra.span color="ink" fontWeight={size === "md" ? "semibold" : "medium"} truncate>
          {c.name}
        </chakra.span>
        {lines.filter(Boolean).map((line, i) => (
          <chakra.span key={i} textStyle="xs" color="ink.muted">
            {line}
          </chakra.span>
        ))}
      </Stack>
    </chakra.span>
  );
}

// RowMenu is the "..." of a row (managers only: the RPCs behind it are
// OWNER + PHARMACIST): open, edit, and archive last, red, under a divider.
// An archived customer cannot be restored (no RPC), so it has no archive item.
function RowMenu({ c, actions }: { c: Customer; actions: RowActions }) {
  const { t } = useTranslation();
  return (
    <Menu.Root positioning={{ placement: "bottom-end" }}>
      <Menu.Trigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          color="brand.fg"
          aria-label={t("v2.customers.row.menu", { name: c.name })}
          onClick={(e) => e.stopPropagation()}
        >
          <icons.more />
        </IconButton>
      </Menu.Trigger>
      <Portal>
        <Menu.Positioner>
          <Menu.Content minW="44" onClick={(e) => e.stopPropagation()}>
            <Menu.Item value="open" onSelect={() => actions.open(c)}>
              <ChevronRightIcon />
              {t("v2.customers.row.open")}
            </Menu.Item>
            <Menu.Item value="edit" onSelect={() => actions.edit(c)}>
              <icons.edit />
              {t("common.edit")}
            </Menu.Item>
            {c.active && (
              <>
                <Menu.Separator />
                <Menu.Item value="archive" color="red.fg" onSelect={() => actions.archive(c)}>
                  <ArchiveIcon />
                  {t("common.archive")}
                </Menu.Item>
              </>
            )}
          </Menu.Content>
        </Menu.Positioner>
      </Portal>
    </Menu.Root>
  );
}

function Since({ c }: { c: Customer }) {
  const lang = useLang();
  return <>{dayText(unixDay(c.createdAt), lang)}</>;
}

export type CustColumn = "name" | "address" | "since" | "actions";

interface Options {
  t: TFunction;
  actions: RowActions;
  // manage: OWNER / PHARMACIST, who may edit and archive.
  manage: boolean;
  phone: boolean;
}

// columnsOf: the initials and name with the phone under it lead, then the
// address and the day the customer was added, and the "..." for managers.
// Sorting is off: the server pages the list. On phones a card shows the name
// with the phone and the address.
export function columnsOf({ t, actions, manage, phone }: Options): Column<Customer, CustColumn>[] {
  const badge = (c: Customer) => (c.active ? [] : [archivedBadge(t)]);
  const menu: Column<Customer, CustColumn>[] = manage
    ? [{ key: "actions", header: "", cell: (c) => <RowMenu c={c} actions={actions} />, sortable: false, width: "3rem", card: "badge" }]
    : [];
  if (phone) {
    return [
      {
        key: "name",
        header: t("customers.name"),
        cell: (c) => <PersonCell c={c} size="md" lines={[c.phone, c.address, ...badge(c)]} />,
        sortable: false,
        card: "title",
      },
      ...menu,
    ];
  }
  return [
    { key: "name", header: t("customers.name"), cell: (c) => <PersonCell c={c} lines={[c.phone, ...badge(c)]} />, sortable: false },
    {
      key: "address",
      header: t("customers.address"),
      cell: (c) => <chakra.span color={c.address ? "ink" : "ink.muted"}>{c.address || "—"}</chakra.span>,
      sortable: false,
    },
    { key: "since", header: t("v2.customers.list.since"), cell: (c) => <Since c={c} />, sortable: false },
    ...menu,
  ];
}
