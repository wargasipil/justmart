import { HStack, Stack } from "@chakra-ui/react";
import {
  type Column,
  DataTable,
  DetailPage,
  EmptyState,
  formatMoney,
  SanSkeleton,
  SearchInput,
  StatusBadge,
  useT,
} from "@wargasipil/san-ui-kit";
import { PackageIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";
import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../../app/QueryArea";
import { PAGE_SIZE, useCategoryProducts } from "../queries";
import { countText, useDebounced } from "../shared";
import { Pager } from "./Pager";
import { ProductNameCell } from "./ProductCell";

type Col = "name" | "category" | "stock" | "price";

export interface ProductsPanelProps {
  c: Category;
  // subs are a group's sub-categories (empty on a sub-category): a group's
  // tab adds the column with the sub-category each product sits in.
  subs: readonly Category[];
}

// ProductsPanel is the products tab (kit guidelines section 5, "Detail
// pages", rule 7): the category's active products (a group's include its
// sub-categories'), server-paginated and searched on the server (name / SKU).
// Picture, name (a link to the product) with its SKU, on a group the
// sub-category, ready stock in the active warehouse with "Habis" at 0, price.
export function ProductsPanel({ c, subs }: ProductsPanelProps) {
  const { t } = useTranslation();
  const { lang } = useT();
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const [pageOf, setPageOf] = useState({ query: "", page: 0 });
  const page = pageOf.query === query ? pageOf.page : 0;
  const q = useCategoryProducts({ categoryId: c.id, query, page });
  const p = (k: string) => t(`v2.categories.products.${k}`);

  const columns = useMemo<Column<Product, Col>[]>(() => {
    const subName = (x: Product) => subs.find((s) => s.id === x.categoryId)?.name ?? t("v2.categories.none");
    return [
      {
        key: "name",
        header: p("colName"),
        cell: (x) => <ProductNameCell id={x.id} name={x.name} sku={x.sku} version={x.imageUpdatedAt} />,
        sortable: false,
        card: "title",
      },
      ...(subs.length > 0
        ? [{ key: "category", header: p("colCategory"), cell: subName, sortable: false } satisfies Column<Product, Col>]
        : []),
      {
        key: "stock",
        header: p("colStock"),
        cell: (x) => (
          <HStack as="span" gap="2" justify="flex-end">
            <span>
              {countText(x.readyStock, lang)}
              {x.unit ? ` ${x.unit}` : ""}
            </span>
            {x.readyStock <= 0n && <StatusBadge status="failed" size="sm" label={p("out")} />}
          </HStack>
        ),
        numeric: true,
        sortable: false,
        card: "badge",
      },
      { key: "price", header: p("colPrice"), cell: (x) => formatMoney(Number(x.unitPrice), lang), numeric: true, sortable: false },
    ];
  }, [t, lang, subs]);

  return (
    <DetailPage.Panel
      value="products"
      actions={
        <SearchInput
          size="sm"
          w={{ base: "full", md: "60" }}
          value={search}
          onValueChange={({ value }) => setSearch(value)}
          placeholder={p("search")}
          aria-label={p("search")}
        />
      }
    >
      <QueryArea query={q} skeleton={<Stack gap="3"><SanSkeleton shape="line" lines={6} /></Stack>}>
        {(data) => (
          <>
            <DataTable.Root<Product, Col>
              rows={data.rows}
              columns={columns}
              rowKey={(x) => x.id}
              pageSize={PAGE_SIZE}
              loading={q.isPlaceholderData}
              label={t("v2.categories.products.label", { name: c.name })}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <PackageIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{query ? t("common.noResults") : p("empty")}</EmptyState.Title>
                    {!query && <EmptyState.Description>{p("emptyHint")}</EmptyState.Description>}
                  </EmptyState.Root>
                }
              />
            </DataTable.Root>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={(n) => setPageOf({ query, page: n })} />
          </>
        )}
      </QueryArea>
    </DetailPage.Panel>
  );
}
