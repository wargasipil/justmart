import { Box, chakra, HStack, Stack } from "@chakra-ui/react";
import { type Column, DataTable, DetailPage, EmptyState, SearchInput, StatusBadge } from "@wargasipil/san-ui-kit";
import { InboxIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Product } from "@gen/inventory_iface/v1/product_pb";
import type { Warehouse } from "@gen/warehouse_iface/v1/warehouse_pb";

import { QueryArea } from "../../../app/QueryArea";
import { TableSkeleton } from "../../suppliers/parts/Skeletons";
import { num, useLang } from "../../transfers/format";
import { Pager } from "../../transfers/parts/Pager";
import { PAGE_SIZE, useLowStockThreshold, useWarehouseProducts } from "../queries";

const k = "v2.warehouses.stock.";

// StockPanel is "Stok per obat" (the kit example's stock TablePanel): every
// product with its ready stock IN THIS warehouse (ListProducts sent with
// X-Warehouse-Id = this one), "Habis" at 0 and "Menipis" at or under the
// shop's low-stock limit (the warehouse figures' rule); server paged and
// searched. A row opens the product.
export function StockPanel({ w }: { w: Warehouse }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);
  const q = useWarehouseProducts(w.id, query, page);
  const limit = useLowStockThreshold().data ?? 0;

  const columns: Column<Product, "product" | "stock">[] = [
    {
      key: "product",
      header: t(`${k}col.product`),
      sortable: false,
      cell: (p) => (
        <Stack as="span" gap="0" minW="0">
          <chakra.span color="ink" fontWeight="medium" truncate>
            {p.name}
          </chakra.span>
          <chakra.span textStyle="xs" color="ink.muted" fontFamily="mono" truncate>
            {p.sku}
          </chakra.span>
        </Stack>
      ),
      card: "title",
    },
    {
      key: "stock",
      header: t(`${k}col.stock`),
      sortable: false,
      numeric: true,
      cell: (p) => {
        const n = Number(p.readyStock);
        return (
          <HStack as="span" gap="2" justify="flex-end">
            <span>{`${num(n, lang)} ${p.unit}`}</span>
            {n === 0 && <StatusBadge status="failed" size="sm" label={t(`${k}out`)} />}
            {n > 0 && n <= limit && <StatusBadge status="warning" size="sm" label={t(`${k}low`)} />}
          </HStack>
        );
      },
      card: "badge",
    },
  ];

  return (
    <DetailPage.Panel
      value="stock"
      count={q.data ? t(`${k}count`, { n: num(q.data.total, lang) }) : undefined}
      actions={
        <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "60" }}>
          <SearchInput
            size="sm"
            w="full"
            value={search}
            onValueChange={({ value }) => setSearch(value)}
            placeholder={t(`${k}search`)}
            aria-label={t(`${k}search`)}
          />
        </Box>
      }
    >
      <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
        {(data) => (
          <DataTable.Root
            rows={data.rows}
            columns={columns}
            rowKey={(p) => p.id}
            pageSize={PAGE_SIZE}
            onRowClick={(p) => navigate(`/products/${p.id}`)}
            label={t(`${k}label`, { name: w.name })}
            size="sm"
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <InboxIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{query ? t(`${k}noMatch`) : t(`${k}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${k}emptyHint`)}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          </DataTable.Root>
        )}
      </QueryArea>
      <Pager page={page} pageSize={PAGE_SIZE} total={q.data?.total ?? 0} onPageChange={setPage} />
    </DetailPage.Panel>
  );
}
