import { chakra, Stack } from "@chakra-ui/react";
import { type Column, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { MailIcon, PhoneIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Supplier } from "@gen/inventory_iface/v1/supplier_pb";

import { money, useLang } from "./format";
import { Initials, NameCell } from "./parts/NameCell";
import { type RowActions, RowEnd, RowMenu } from "./parts/RowMenu";

// SupplierRow is a supplier with what the list shows of it: what the shop
// owes it and its open POs (GetSupplierBalances; archived suppliers have
// none there).
export interface SupplierRow {
  s: Supplier;
  owed: bigint;
  open: number;
}

export type SupColumn = "name" | "contact" | "orders" | "owed" | "actions";
export const optionalColumns = ["contact", "orders", "owed"] as const;
export type OptionalColumn = (typeof optionalColumns)[number];

export const statusBadge = (s: Supplier, t: TFunction) => (
  <StatusBadge
    status={s.active ? "passed" : "skipped"}
    size="sm"
    label={s.active ? t("common.active") : t("common.archived")}
  />
);

function Owed({ owed }: { owed: bigint }) {
  const lang = useLang();
  if (owed <= 0n) return <chakra.span color="ink.muted">—</chakra.span>;
  return (
    <chakra.span fontWeight="bold" color="ink" whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
      {money(owed, lang)}
    </chakra.span>
  );
}

function ContactCell({ s }: { s: Supplier }) {
  const line = (icon: ReactNode, text: string) => (
    <chakra.span display="flex" alignItems="center" gap="1.5" textStyle="sm" color={text ? "ink" : "ink.muted"}>
      <chakra.span color="ink.muted" display="inline-flex" aria-hidden>
        {icon}
      </chakra.span>
      {text || "—"}
    </chakra.span>
  );
  return (
    <Stack gap="0.5">
      {line(<PhoneIcon size={13} />, s.phone)}
      {line(<MailIcon size={13} />, s.contactEmail)}
    </Stack>
  );
}

interface Options {
  t: TFunction;
  actions: RowActions;
  hidden: ReadonlySet<OptionalColumn>;
  phone: boolean;
}

// columnsOf: the initials and name with the code under it lead, then the
// phone and email, the open POs, what the shop owes it (right), and Pay with
// the "...". Sorting is off: the server pages the list (no sort parameter).
// On phones a card shows the name with "code · phone", what is owed and "...".
export function columnsOf({ t, actions, hidden, phone }: Options): Column<SupplierRow, SupColumn>[] {
  const openText = (r: SupplierRow) => (r.open > 0 ? t("v2.suppliers.list.openOrders", { count: r.open }) : "—");
  const archived = (r: SupplierRow) => (r.s.active ? [] : [statusBadge(r.s, t)]);
  if (phone) {
    return [
      {
        key: "name",
        header: t("inventory.suppliers.name"),
        cell: (r) => (
          <NameCell
            picture={<Initials name={r.s.name} size="md" />}
            name={r.s.name}
            strong
            mono={false}
            lines={[[r.s.code, r.s.phone].filter(Boolean).join(" · "), ...(r.open > 0 ? [openText(r)] : []), ...archived(r)]}
          />
        ),
        sortable: false,
        card: "title",
      },
      { key: "owed", header: t("v2.suppliers.list.owed"), cell: (r) => <Owed owed={r.owed} />, numeric: true, sortable: false, card: "badge" },
      {
        key: "actions",
        header: "",
        cell: (r) => <RowMenu s={r.s} actions={actions} withPay={r.owed > 0n && r.s.active} />,
        sortable: false,
        card: "badge",
      },
    ];
  }
  const all: Column<SupplierRow, SupColumn>[] = [
    {
      key: "name",
      header: t("inventory.suppliers.name"),
      cell: (r) => <NameCell picture={<Initials name={r.s.name} />} name={r.s.name} lines={[r.s.code, ...archived(r)]} />,
      sortable: false,
    },
    { key: "contact", header: t("v2.suppliers.list.contact"), cell: (r) => <ContactCell s={r.s} />, sortable: false },
    {
      key: "orders",
      header: t("v2.suppliers.list.orders"),
      cell: (r) => (
        <chakra.span color={r.open > 0 ? "ink" : "ink.muted"} textStyle="sm">
          {openText(r)}
        </chakra.span>
      ),
      sortable: false,
    },
    { key: "owed", header: t("v2.suppliers.list.owed"), cell: (r) => <Owed owed={r.owed} />, numeric: true, sortable: false },
    { key: "actions", header: "", cell: (r) => <RowEnd row={r} actions={actions} />, sortable: false, width: "8rem" },
  ];
  return all.filter((c) => !hidden.has(c.key as OptionalColumn));
}
