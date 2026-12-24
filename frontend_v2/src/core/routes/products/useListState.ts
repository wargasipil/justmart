import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import { ProductKind } from "@gen/inventory_iface/v1/product_pb";

import { noFilter, type ProductListFilter } from "./queries";

// The list's search, filters and page live in the URL (?q=&cat=&opname=
// &archived=1&page=), so coming back from a product's page or the form shows
// the same list. The search box is debounced into the query the server gets.
// The split view's open product and its tab ride along (?view=&vtab=): they
// survive a new search, filter or page, and every change REPLACES the
// history entry (Back never steps through each product viewed).
export function useListState(kind: ProductKind = ProductKind.UNSPECIFIED) {
  const [params, setParams] = useSearchParams();
  const filter: ProductListFilter = useMemo(
    () => ({
      query: params.get("q") ?? "",
      categoryId: params.get("cat") ?? "",
      opnameBefore: params.get("opname") ?? "",
      archived: params.get("archived") === "1",
      kind,
    }),
    [params, kind],
  );
  const page = Math.max(1, Number(params.get("page")) || 1);
  const view = params.get("view") ?? "";
  const vtab = params.get("vtab") ?? "";
  const [search, setSearch] = useState(filter.query);

  const write = (f: ProductListFilter, nextPage = 1, open: { view: string; vtab: string } = { view, vtab }) => {
    const next = new URLSearchParams();
    if (f.query) next.set("q", f.query);
    if (f.categoryId) next.set("cat", f.categoryId);
    if (f.opnameBefore) next.set("opname", f.opnameBefore);
    if (f.archived) next.set("archived", "1");
    if (nextPage > 1) next.set("page", String(nextPage));
    if (open.view) next.set("view", open.view);
    if (open.view && open.vtab && open.vtab !== "summary") next.set("vtab", open.vtab);
    setParams(next, { replace: true });
  };

  // 250 ms after the last key, as in the old list.
  useEffect(() => {
    const q = search.trim();
    if (q === filter.query) return;
    const h = setTimeout(() => write({ ...filter, query: q }), 250);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  return {
    filter,
    page,
    search,
    setSearch,
    setPage: (p: number) => write(filter, p),
    // view / vtab: the product open in the split view ("" = none) and its tab.
    view,
    vtab: vtab || "summary",
    // openView shows a product; without a tab it keeps the one open now.
    openView: (id: string, tab = vtab) => write(filter, page, { view: id, vtab: tab }),
    setVtab: (tab: string) => write(filter, page, { view, vtab: tab }),
    closeView: () => write(filter, page, { view: "", vtab: "" }),
    setFilter: (f: Omit<ProductListFilter, "query" | "kind">) => write({ ...f, query: filter.query, kind }),
    reset: () => {
      setSearch("");
      write({ ...noFilter, kind });
    },
  };
}
