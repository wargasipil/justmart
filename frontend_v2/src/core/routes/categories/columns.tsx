import type { Column } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import type { RowActions } from "./actions";
import { CategoryCell } from "./parts/cells";
import { type OptionalColumn, RowMenu } from "./parts/menus";
import { type CategoryRow, isGroup, noteOf } from "./tree";

export type CatColumn = "name" | "note" | "count" | "actions";

interface ColumnsOptions {
  t: TFunction;
  actions: RowActions;
  hidden: ReadonlySet<OptionalColumn>;
  // open are the groups shown open (their folder opens too).
  open: ReadonlySet<string>;
  phone: boolean;
  // rx: the pack sells on prescription (the "Perlu resep" mark shows).
  rx: boolean;
}

// columnsOf gives the tree list's columns (kit guidelines section 6, rule 1
// and the tree guideline): the category (a group's folder, a sub-category's
// tag, groups in bold), its description ("Perlu resep" first when marked),
// the product count (right) and the "...". On phones a card shows the name
// with the description and the count under it, and the "...".
export function columnsOf({ t, actions, hidden, open, phone, rx }: ColumnsOptions): Column<CategoryRow, CatColumn>[] {
  const note = (r: CategoryRow) => noteOf(r.c, rx ? t("v2.categories.rx") : null);
  const menu: Column<CategoryRow, CatColumn> = {
    key: "actions",
    header: "",
    cell: (r) => <RowMenu c={r.c} actions={actions} />,
    sortable: false,
    width: "3rem",
    card: "badge",
  };
  const name: Column<CategoryRow, CatColumn> = {
    key: "name",
    header: t("v2.categories.col.name"),
    value: (r) => r.c.name,
    cell: (r) => (
      <CategoryCell
        c={r.c}
        open={isGroup(r.c) && open.has(r.c.id)}
        lines={phone ? [note(r), t("v2.categories.countShort", { count: r.count })].filter(Boolean) : []}
      />
    ),
    card: "title",
  };
  if (phone) return [name, menu];
  const all: Column<CategoryRow, CatColumn>[] = [
    name,
    { key: "note", header: t("v2.categories.col.note"), value: note, cell: (r) => note(r) || "" },
    { key: "count", header: t("v2.categories.col.count"), value: (r) => r.count, numeric: true },
    menu,
  ];
  return all.filter((c) => !hidden.has(c.key as OptionalColumn));
}

// groupKeys lists the groups among the rows (what the tree can open).
export const groupKeys = (rows: readonly CategoryRow[]) => rows.filter((r) => isGroup(r.c)).map((r) => r.c.id);
