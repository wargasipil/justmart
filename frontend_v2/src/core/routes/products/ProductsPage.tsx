import { Button, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, confirm, DataTable, icons, notify, PageHeader, SanSkeleton, useT } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { useAppTitle } from "../../queries/settings";
import { columnsOf, type ProdColumn } from "./columns";
import { ImportDialog } from "./import/ImportDialog";
import { FilterButton } from "./parts/FilterButton";
import { FilterChips } from "./parts/FilterChips";
import { NoProducts } from "./parts/NoProducts";
import { Pager } from "./parts/Pager";
import type { RowActions } from "./parts/RowMenu";
import { SummaryRow } from "./parts/SummaryRow";
import {
  PAGE_SIZE,
  useArchiveProduct,
  useCategories,
  useLowStockThreshold,
  useProductList,
  useProductSummary,
  useUnarchiveProduct,
} from "./queries";
import { useListState } from "./useListState";

// ProductsPage is /products, the catalog ("Obat" in pharmacy mode), ported
// from the kit's Products example onto ListProducts: the count, Import
// (outline) and Add (solid) for managers, the stock tiles, the search by name
// or SKU, Filter (category, archived, opname) with its chips, the table with
// the stock badges and the row's "...". Every role reads it; the till sees no
// write control. Search, filters and pages run on the server.
export default function ProductsPage() {
  const { t } = useTranslation();
  const { lang } = useT();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manage = canManageProducts(user?.role);
  const rx = usePack().features.prescriptions;
  const shop = useAppTitle();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [importOpen, setImportOpen] = useState(false);

  const list = useListState();
  const { filter } = list;
  const listQ = useProductList(filter, list.page);
  const summaryQ = useProductSummary(filter);
  const categoriesQ = useCategories();
  const categories = categoriesQ.data ?? [];
  const threshold = useLowStockThreshold(manage);
  const archive = useArchiveProduct();
  const unarchive = useUnarchiveProduct();

  const actions: RowActions = useMemo(
    () => ({
      manage,
      open: (p) => navigate(`/products/${p.id}`),
      edit: (p) => navigate(`/products/${p.id}/edit`),
      archive: async (p) => {
        const ok = await confirm({
          title: t("v2.products.archive.title", { name: p.name }),
          description: t("v2.products.archive.text"),
          confirmLabel: t("common.archive"),
          destructive: true,
          onConfirm: async () => void (await archive.mutateAsync(p.id)),
        });
        if (ok) notify(t("v2.products.archive.done", { name: p.name }), "success");
      },
      restore: async (p) => {
        const ok = await confirm({
          title: t("v2.products.restore.title", { name: p.name }),
          description: t("v2.products.restore.text"),
          confirmLabel: t("inventory.products.unarchive"),
          onConfirm: async () => void (await unarchive.mutateAsync(p.id)),
        });
        if (ok) notify(t("v2.products.restore.done", { name: p.name }), "success");
      },
    }),
    [manage, navigate, t, archive, unarchive],
  );

  const columns = useMemo(
    () => columnsOf({ t, lang, actions, categories, threshold, pharmacy: rx, phone }),
    [t, lang, actions, categories, threshold, rx, phone],
  );

  const onAdd = () => navigate("/products/new");
  const add = { value: "add", label: t("inventory.products.addTitle"), icon: <icons.add />, onSelect: onAdd };
  const importAction = { value: "import", label: t("v2.products.list.import"), icon: <icons.upload />, onSelect: () => setImportOpen(true) };
  const total = listQ.data?.total ?? 0;

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("inventory.products.title")}</PageHeader.Title>
        <PageHeader.Description>
          {listQ.data ? t("v2.products.list.description", { count: total, shop }) : t("inventory.products.description")}
        </PageHeader.Description>
        {manage && (
          <PageHeader.Actions>
            {phone ? (
              <AppShell.PageActions main={add} more={[importAction]} phoneOnly />
            ) : (
              <>
                <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
                  <icons.upload />
                  {t("v2.products.list.import")}
                </Button>
                <AppShell.PageActions main={add} />
              </>
            )}
          </PageHeader.Actions>
        )}
      </PageHeader.Root>

      <SummaryRow data={summaryQ.data} loading={summaryQ.isPending} />

      <QueryArea query={listQ} skeleton={<ListSkeleton />}>
        {(data) => (
          <>
            <DataTable.Root<Product, ProdColumn>
              rows={data.rows}
              columns={columns}
              rowKey={(p) => p.id}
              // The server searched already: every row it sent matches.
              search={() => true}
              query={list.search}
              onQueryChange={({ query }) => list.setSearch(query)}
              pageSize={PAGE_SIZE}
              loading={listQ.isPlaceholderData && listQ.isFetching}
              onRowClick={actions.open}
              label={t("inventory.products.title")}
            >
              <DataTable.Toolbar>
                <DataTable.Search placeholder={t("inventory.products.searchPlaceholder")} />
                <FilterButton
                  filter={filter}
                  categories={categories}
                  onApply={(f) => list.setFilter(f)}
                />
              </DataTable.Toolbar>
              <FilterChips filter={filter} categories={categories} onChange={(f) => list.setFilter(f)} />
              <DataTable.Table
                empty={
                  <NoProducts
                    pharmacy={rx}
                    filtered={!!(filter.query || filter.categoryId || filter.opnameBefore || filter.archived)}
                    onAdd={manage && !filter.archived ? onAdd : undefined}
                    onImport={manage ? () => setImportOpen(true) : undefined}
                  />
                }
              />
            </DataTable.Root>
            <Pager page={list.page} pageSize={PAGE_SIZE} total={data.total} onPageChange={list.setPage} />
          </>
        )}
      </QueryArea>

      {manage && <ImportDialog open={importOpen} onOpenChange={setImportOpen} pharmacy={rx} />}
    </AppShell.Page>
  );
}

function ListSkeleton() {
  return (
    <Stack gap="3">
      <SanSkeleton shape="block" h="9" w={{ base: "full", md: "md" }} />
      {Array.from({ length: 8 }, (_, i) => (
        <SanSkeleton key={i} shape="line" h="8" />
      ))}
    </Stack>
  );
}
