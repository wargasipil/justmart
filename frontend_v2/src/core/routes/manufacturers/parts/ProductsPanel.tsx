import { HStack, Stack, Switch } from "@chakra-ui/react";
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
import { useNavigate } from "react-router";

import type { Manufacturer, ManufacturerProduct } from "@gen/inventory_iface/v1/manufacturer_pb";

import { QueryArea } from "../../../app/QueryArea";
import { PAGE_SIZE, useManufacturerProductsQuery } from "../queries";
import { countText, useDebounced } from "../shared";
import { NameCell, ProductThumb } from "./cells";
import { Pager } from "./Pager";

type Col = "name" | "price" | "stock";

// ProductsPanel is the products tab (kit guidelines section 5, "Detail
// pages", rule 7): the catalog this manufacturer makes, server-paginated and
// searched on the server (name / SKU), with the old page's "show archived"
// switch. Ready stock is the active warehouse's, with "Habis" at 0 (the kit's
// "Low" badge needs a low-stock threshold this RPC does not carry). A row
// opens the product.
export function ProductsPanel({ m }: { m: Manufacturer }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const query = useDebounced(search);
  const [archived, setArchived] = useState(false);
  const [pageOf, setPageOf] = useState({ key: "", page: 0 });
  const key = `${query}|${archived}`;
  const page = pageOf.key === key ? pageOf.page : 0;
  const q = useManufacturerProductsQuery({ manufacturerId: m.id, query, includeArchived: archived, page });

  const columns = useMemo<Column<ManufacturerProduct, Col>[]>(
    () => [
      {
        key: "name",
        header: t("inventory.manufacturers.productName"),
        cell: (p) => <NameCell picture={<ProductThumb />} name={p.name} lines={[p.sku]} />,
        sortable: false,
        card: "title",
      },
      {
        key: "price",
        header: t("inventory.manufacturers.productPrice"),
        cell: (p) => formatMoney(Number(p.unitPrice), lang),
        numeric: true,
        sortable: false,
      },
      {
        key: "stock",
        header: t("inventory.manufacturers.productReady"),
        cell: (p) => (
          <HStack as="span" gap="2" justify="flex-end">
            <span>
              {countText(p.readyStock, lang)}
              {p.baseUnit ? ` ${p.baseUnit}` : ""}
            </span>
            {!p.active ? (
              <StatusBadge status="skipped" size="sm" label={t("common.archived")} />
            ) : p.readyStock <= 0n ? (
              <StatusBadge status="failed" size="sm" label={t("v2.manufacturers.products.out")} />
            ) : null}
          </HStack>
        ),
        numeric: true,
        sortable: false,
        card: "badge",
      },
    ],
    [t, lang],
  );

  return (
    <DetailPage.Panel
      value="products"
      actions={
        <HStack gap="3" wrap="wrap">
          <Switch.Root size="sm" checked={archived} onCheckedChange={(d) => setArchived(d.checked)}>
            <Switch.HiddenInput />
            <Switch.Control />
            <Switch.Label>{t("common.showArchived")}</Switch.Label>
          </Switch.Root>
          <SearchInput
            size="sm"
            w={{ base: "full", md: "60" }}
            value={search}
            onValueChange={({ value }) => setSearch(value)}
            placeholder={t("inventory.manufacturers.productsSearchPlaceholder")}
            aria-label={t("inventory.manufacturers.productsSearchPlaceholder")}
          />
        </HStack>
      }
    >
      <QueryArea
        query={q}
        skeleton={
          <Stack gap="3">
            <SanSkeleton shape="line" lines={6} />
          </Stack>
        }
      >
        {(data) => (
          <>
            <DataTable.Root<ManufacturerProduct, Col>
              rows={data.rows}
              columns={columns}
              rowKey={(p) => p.productId}
              pageSize={PAGE_SIZE}
              loading={q.isPlaceholderData}
              onRowClick={(p) => navigate(`/products/${p.productId}`)}
              label={t("v2.manufacturers.products.label", { name: m.name })}
              size="sm"
            >
              <DataTable.Table
                empty={
                  <EmptyState.Root size="sm">
                    <EmptyState.Indicator>
                      <PackageIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{query ? t("common.noResults") : t("v2.manufacturers.products.empty")}</EmptyState.Title>
                    {!query && <EmptyState.Description>{t("v2.manufacturers.products.emptyHint")}</EmptyState.Description>}
                  </EmptyState.Root>
                }
              />
            </DataTable.Root>
            <Pager page={page} pageSize={PAGE_SIZE} total={data.total} onPageChange={(p) => setPageOf({ key, page: p })} />
          </>
        )}
      </QueryArea>
    </DetailPage.Panel>
  );
}
