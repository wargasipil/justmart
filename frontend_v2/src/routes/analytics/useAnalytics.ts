import { filterRows, type SortState, todayOf } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { type DailyKey, dailyValue, type Grain } from "./model/figures";
import { type Period, quickPeriod } from "./model/period";
import { type ProductKey, productValue, searchProduct, searchUser, sortedRows, type UserKey, userValue } from "./model/rows";
import { defaultModes, type Mode, type View, viewOf } from "./model/view";
import { useCompared, useDaily, useProducts, useUsers } from "./queries";

// The page's state (kit Analytics example): the view (in the URL, ?view=),
// the period (the last 14 days at first), days / weeks / months, chart or
// table per view, the hidden columns, the sort and the search of each table,
// and the rows worked out from the server's figures. The sorted and searched
// rows are what the phone cards and the CSV show.

export interface Sorts {
  daily: SortState<DailyKey> | null;
  products: SortState<ProductKey> | null;
  users: SortState<UserKey> | null;
}

const firstSorts: Sorts = {
  daily: { key: "date", desc: false },
  products: { key: "value", desc: true },
  users: { key: "sales", desc: true },
};

export function useAnalytics() {
  const [params, setParams] = useSearchParams();
  const { legacy } = useParams();
  const navigate = useNavigate();
  const view = viewOf(params.get("view") ?? legacy ?? null);
  const setView = (v: View) =>
    legacy
      ? navigate(v === "daily" ? "/analytics" : `/analytics?view=${v}`, { replace: true })
      : setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (v === "daily") next.delete("view");
        else next.set("view", v);
        return next;
      },
      { replace: true },
    );
  const [period, setPeriod] = useState<Period>(() => quickPeriod("last14", todayOf()));
  const [grain, setGrain] = useState<Grain>("day");
  const [modes, setModes] = useState<Record<View, Mode>>(defaultModes);
  const [hidden, setHidden] = useState<Record<View, string[]>>({ daily: [], products: [], users: [] });
  const [sorts, setSorts] = useState<Sorts>(firstSorts);
  const [queries, setQueries] = useState<Record<View, string>>({ daily: "", products: "", users: "" });

  const comparedQ = useCompared(period);
  const dailyQ = useDaily(period, grain, view === "daily");
  const productsQ = useProducts(period, view === "products");
  const usersQ = useUsers(period, view === "users");
  const days = useMemo(() => dailyQ.data ?? [], [dailyQ.data]);
  const products = useMemo(() => productsQ.data?.rows ?? [], [productsQ.data]);
  const users = useMemo(() => usersQ.data?.rows ?? [], [usersQ.data]);
  const shown = useMemo(
    () => ({
      daily: sortedRows(days, sorts.daily, dailyValue),
      products: sortedRows(filterRows(products, queries.products, searchProduct), sorts.products, productValue),
      users: sortedRows(filterRows(users, queries.users, searchUser), sorts.users, userValue),
    }),
    [days, products, users, sorts, queries],
  );
  const viewQ = view === "daily" ? dailyQ : view === "products" ? productsQ : usersQ;

  return {
    view,
    setView,
    period,
    setPeriod,
    grain,
    setGrain,
    mode: modes[view],
    setMode: (m: Mode) => setModes((all) => ({ ...all, [view]: m })),
    hidden: hidden[view],
    setHidden: (keys: string[]) => setHidden((all) => ({ ...all, [view]: keys })),
    sorts,
    setSort: <V extends View>(v: V, s: Sorts[V]) => setSorts((all) => ({ ...all, [v]: s })),
    queries,
    setQuery: (v: View, q: string) => setQueries((all) => ({ ...all, [v]: q })),
    compared: comparedQ.data,
    comparedQ,
    viewQ,
    truncated: view === "products" ? productsQ.data?.truncated : view === "users" ? usersQ.data?.truncated : false,
    days,
    products,
    users,
    shown,
  };
}

export type AnalyticsState = ReturnType<typeof useAnalytics>;
