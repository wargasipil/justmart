import { type Column, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { Manufacturer } from "@gen/inventory_iface/v1/manufacturer_pb";

import type { RowActions } from "./actions";
import { ContactCell, MakerLogo, NameCell } from "./parts/cells";
import { RowMenu } from "./parts/RowMenu";
import type { OptionalColumn } from "./parts/Toolbar";

export type MfColumn = "name" | "contact" | "status" | "actions";

export const statusBadge = (m: Manufacturer, t: TFunction) => (
  <StatusBadge
    status={m.active ? "passed" : "skipped"}
    size="sm"
    label={t(m.active ? "common.active" : "common.archived")}
  />
);

interface ColumnsOptions {
  t: TFunction;
  actions: RowActions;
  hidden: ReadonlySet<OptionalColumn>;
  // phone: the cards' layout, one card per manufacturer.
  phone: boolean;
}

// columnsOf gives the list's columns (kit guidelines section 6, rule 1): the
// logo and name with the code under it, contact, status, and the "..." menu.
// The kit example's City (Justmart has one address field, no city) and
// Medicines count (no per-manufacturer product count in ListManufacturers)
// are left out. Sorting is off: the server pages in name order, and sorting
// one page would mislead.
export function columnsOf({ t, actions, hidden, phone }: ColumnsOptions): Column<Manufacturer, MfColumn>[] {
  const menu: Column<Manufacturer, MfColumn> = {
    key: "actions",
    header: "",
    cell: (m) => <RowMenu m={m} actions={actions} />,
    sortable: false,
    width: "3rem",
    card: "badge",
  };
  if (phone) {
    return [
      {
        key: "name",
        header: t("inventory.manufacturers.name"),
        cell: (m) => (
          <NameCell
            picture={<MakerLogo name={m.name} size="md" />}
            name={m.name}
            strong
            lines={[m.active ? m.code : `${m.code} · ${t("common.archived")}`]}
          />
        ),
        sortable: false,
        card: "title",
      },
      menu,
    ];
  }
  const all: Column<Manufacturer, MfColumn>[] = [
    {
      key: "name",
      header: t("inventory.manufacturers.name"),
      cell: (m) => <NameCell picture={<MakerLogo name={m.name} />} name={m.name} lines={[m.code]} />,
      sortable: false,
    },
    {
      key: "contact",
      header: t("v2.manufacturers.col.contact"),
      cell: (m) => <ContactCell phone={m.phone} email={m.contactEmail} none={t("v2.manufacturers.detail.none")} />,
      sortable: false,
    },
    { key: "status", header: t("v2.manufacturers.col.status"), cell: (m) => statusBadge(m, t), sortable: false },
    menu,
  ];
  return all.filter((c) => !hidden.has(c.key as OptionalColumn));
}
