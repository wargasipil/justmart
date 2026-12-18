import type { SortState } from "@wargasipil/san-ui-kit";

import { dailyColumns } from "./dailyColumns";
import type { Bucket, DailyKey } from "./model/figures";
import type { Words } from "./model/format";
import { type ProductKey, type ProductRow, searchProduct, searchUser, type UserKey, type UserRow } from "./model/rows";
import { type AnaColumn, csvTable, shownColumns, type View } from "./model/view";
import { productColumns } from "./productColumns";
import type { AnalyticsState } from "./useAnalytics";
import { userColumns } from "./userColumns";

// TableSpec is what the table of one view needs (kit Analytics example): its
// columns, its rows (for the table that sorts and searches them itself), the
// sorted and searched rows (for the phone cards and the CSV), its sort, its
// search and where a row leads.
export interface TableSpec<T, K extends string> {
  columns: AnaColumn<T, K>[];
  rows: readonly T[];
  shown: readonly T[];
  rowKey(row: T): string;
  label: string;
  sort: SortState<K> | null;
  onSort(s: SortState<K> | null): void;
  query: string;
  onQuery(q: string): void;
  search?(row: T, query: string): boolean;
  searchLabel?: string;
  onRowClick?(row: T): void;
  loading: boolean;
}

export interface Tables {
  daily: TableSpec<Bucket, DailyKey>;
  products: TableSpec<ProductRow, ProductKey>;
  users: TableSpec<UserRow, UserKey>;
}

// withSpec calls f with the table of the view on show, whatever its row type.
export function withSpec<R>(tables: Tables, view: View, f: <T, K extends string>(spec: TableSpec<T, K>) => R): R {
  if (view === "daily") return f(tables.daily);
  if (view === "products") return f(tables.products);
  return f(tables.users);
}

// csvOf is the CSV of the view's table: its shown columns, its rows in their order.
export const csvOf = (tables: Tables, view: View, hidden: readonly string[]) =>
  withSpec(tables, view, (spec) => csvTable(shownColumns(spec.columns, hidden), spec.shown));

export interface Links {
  product(id: string): void;
  // user is unset when the signed-in person cannot open the users page.
  user?(id: string): void;
}

// tablesOf builds the three tables. A product row opens its product page; a
// cashier's row opens their user page (for the owner, who manages users).
export function tablesOf(s: AnalyticsState, w: Words, phone: boolean, links: Links): Tables {
  const { t } = w;
  const loading = s.viewQ.isPending || s.viewQ.isPlaceholderData;
  return {
    daily: {
      columns: dailyColumns({ ...w, grain: s.grain, phone, basis: s.basis }),
      rows: s.days,
      shown: s.shown.daily,
      rowKey: (b) => b.key,
      label: t("ana.label.daily"),
      sort: s.sorts.daily,
      onSort: (x) => s.setSort("daily", x),
      query: "",
      onQuery: () => {},
      loading,
    },
    products: {
      columns: productColumns({ ...w, phone }),
      rows: s.products,
      shown: s.shown.products,
      rowKey: (r) => r.id,
      label: t("ana.label.products"),
      sort: s.sorts.products,
      onSort: (x) => s.setSort("products", x),
      query: s.queries.products,
      onQuery: (q) => s.setQuery("products", q),
      search: searchProduct,
      searchLabel: t("ana.search.products"),
      onRowClick: (r) => links.product(r.id),
      loading,
    },
    users: {
      columns: userColumns({ ...w, phone, basis: s.basis }),

      rows: s.users,
      shown: s.shown.users,
      rowKey: (r) => r.id,
      label: t("ana.label.users"),
      sort: s.sorts.users,
      onSort: (x) => s.setSort("users", x),
      query: s.queries.users,
      onQuery: (q) => s.setQuery("users", q),
      search: searchUser,
      searchLabel: t("ana.search.users"),
      onRowClick: links.user ? (r) => links.user!(r.id) : undefined,
      loading,
    },
  };
}
