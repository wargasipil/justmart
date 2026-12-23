import { Button, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, confirm, DataTable, icons, PageHeader, SanSkeleton, useT } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { ProductKind, type Product } from "@gen/inventory_iface/v1/product_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { downloadCsv } from "../../lib/csv";
import { canManageProducts, canPrintLabels } from "../../lib/roles";
import { usePack } from "../../pack/active";
import { useAppTitle } from "../../queries/settings";
import { columnsOf, type ProdColumn } from "./columns";
import { ImportDialog } from "./import/ImportDialog";
import { productCsvColumns, productCsvRow, productsCsvName } from "./model/exportCsv";
import { unitGroups } from "./model/stockUnit";
import { applyTableSelection, refreshPicked, selectionKeys, type Picked } from "./model/selection";
import { BulkLabelDialog } from "./parts/BulkLabelDialog";
import { FilterButton } from "./parts/FilterButton";
import { FilterChips } from "./parts/FilterChips";
import { LabelSelectionBar } from "./parts/LabelSelectionBar";
import { NoProducts } from "./parts/NoProducts";
import { Pager } from "./parts/Pager";
import { PhoneFilters } from "./parts/PhoneFilters";
import type { RowActions } from "./parts/RowMenu";
import { SummaryRow } from "./parts/SummaryRow";
import { TableMenu } from "./parts/TableMenu";
import { type OptionalColumn, readHidden, readStockUnits, saveHidden, saveStockUnits, toggled } from "./prefs";
import {
  fetchProductsForExport,
  PAGE_SIZE,
  supplierNames,
  useArchiveProduct,
  useCategories,
  useLowStockThreshold,
  useProductList,
  useProductSummary,
  useSupplierNames,
  useUnarchiveProduct,
  useUnitCatalog,
} from "./queries";
import { useListState } from "./useListState";
import { newProductPath, PRODUCTS_VIEW, type AddState, type CatalogView } from "./view";

// The table's row key, stable across renders (the kit re-runs its selection
// prune whenever it changes).
const productKey = (p: Product) => p.id;
const NO_PICKS: Picked<Product> = new Map();

// ProductsPage is /products, the catalog ("Obat" in pharmacy mode), ported
// from the kit's Products example onto ListProducts: the count, Import
// (outline) and Add (solid) for managers, the stock tiles, the search by name
// or SKU, Filter (category, archived, opname) with its chips, the "..." with
// Kolom (the old list's columns, restock group included), Satuan stok (stock
// read in strip/box per base unit) and Ekspor CSV (every matching product,
// the old list's twelve columns), the table with the stock badges and the
// row's "...". On phones one filter button holds the filters, the stock unit
// and the export. Every role reads it (cost is readable by every role); the
// till sees no write control. Search, filters and pages run on the server.
// `view` narrows it to one kind of product with its own words (a pack page:
// the restaurant's Menu and Bahan baku); the default is the whole catalog.
export default function ProductsPage({ view = PRODUCTS_VIEW }: { view?: CatalogView }) {
  const { t } = useTranslation();
  const { lang } = useT();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manage = canManageProducts(user?.role);
  const rx = usePack().features.prescriptions;
  const shop = useAppTitle();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [importOpen, setImportOpen] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<OptionalColumn>>(() => readHidden());
  const [stockUnits, setStockUnits] = useState<Record<string, string>>(() => readStockUnits());

  const list = useListState(view.kind);
  const { filter } = list;
  const listQ = useProductList(filter, list.page);
  const summaryQ = useProductSummary(filter);
  const categoriesQ = useCategories();
  const categories = categoriesQ.data ?? [];
  const threshold = useLowStockThreshold(manage);
  const archive = useArchiveProduct();
  const unarchive = useUnarchiveProduct();
  const catalogQ = useUnitCatalog();
  const rows = listQ.data?.rows;
  const groups = useMemo(() => unitGroups(catalogQ.data ?? [], rows ?? []), [catalogQ.data, rows]);
  const showSupplier = !phone && !hidden.has("lastSupplier");
  const namesQ = useSupplierNames((rows ?? []).map((p) => p.lastRestockSupplierId), showSupplier);
  const names = namesQ.data;

  // Cetak label (n): the picked products, kept across pages, search and
  // filters (card CF3). Every role that may print a label may pick.
  const printLabels = canPrintLabels(user?.role);
  const [picked, setPicked] = useState<Picked<Product>>(NO_PICKS);
  const [labeling, setLabeling] = useState(false);
  const pickedKeys = useMemo(() => selectionKeys(picked), [picked]);
  const pickedProducts = useMemo(() => [...picked.values()], [picked]);
  useEffect(() => {
    if (rows) setPicked((cur) => refreshPicked(cur, rows, productKey));
  }, [rows]);
  const clearPicks = () => setPicked(NO_PICKS);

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
    () =>
      columnsOf({
        t,
        lang,
        actions,
        categories,
        threshold,
        pharmacy: rx,
        phone,
        hidden,
        stockUnits,
        supplierName: (id) => names?.get(id) ?? "",
      }),
    [t, lang, actions, categories, threshold, rx, phone, hidden, stockUnits, names],
  );

  const toggleColumn = (c: OptionalColumn) =>
    setHidden((h) => {
      const next = toggled(h, c);
      saveHidden(next);
      return next;
    });
  const setStockUnit = (base: string, pack: string) =>
    setStockUnits((s) => {
      const next = { ...s, [base]: pack };
      saveStockUnits(next);
      return next;
    });

  const exportCsv = async () => {
    try {
      const all = await fetchProductsForExport(filter);
      const sup = await supplierNames(all.rows.map((p) => p.lastRestockSupplierId));
      downloadCsv(
        productsCsvName(t("glossary.product")),
        all.rows.map((p) => productCsvRow(p, (id) => sup.get(id) ?? "")),
        productCsvColumns(t),
      );
      if (all.capped) notify(t("v2.products.menu.exportedCapped", { n: all.rows.length, total: all.total }), "warning");
      else notify(t("v2.products.menu.exported", { count: all.rows.length }), "success");
    } catch (err) {
      notify.failed({ title: t("v2.products.menu.exportFailed"), error: err });
    }
  };

  const onAdd = () => navigate(newProductPath(view), { state: { back: view.path, backLabel: view.title, title: view.add } satisfies AddState });
  const add = { value: "add", label: t(view.add), icon: <icons.add />, onSelect: onAdd };
  const importAction = { value: "import", label: t("v2.products.list.import"), icon: <icons.upload />, onSelect: () => setImportOpen(true) };
  const total = listQ.data?.total ?? 0;
  // The import file makes items sold at the till: not offered on a list of
  // ingredients (they are added one by one until an ingredient import exists).
  const canImport = manage && view.kind !== ProductKind.INGREDIENT;

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(view.title)}</PageHeader.Title>
        <PageHeader.Description>
          {listQ.data || view !== PRODUCTS_VIEW ? t(view.description, { count: total, shop }) : t("inventory.products.description")}
        </PageHeader.Description>
        {manage && (
          <PageHeader.Actions>
            {phone ? (
              picked.size === 0 && <AppShell.PageActions main={add} more={canImport ? [importAction] : []} phoneOnly />
            ) : (
              <>
                {canImport && (
                  <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
                    <icons.upload />
                    {t("v2.products.list.import")}
                  </Button>
                )}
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
              rowKey={productKey}
              // The server searched already: every row it sent matches.
              search={() => true}
              query={list.search}
              onQueryChange={({ query }) => list.setSearch(query)}
              pageSize={PAGE_SIZE}
              loading={listQ.isPlaceholderData && listQ.isFetching}
              onRowClick={actions.open}
              label={t(view.title)}
              selectable={printLabels}
              selection={pickedKeys}
              onSelectionChange={({ selection }) => setPicked((cur) => applyTableSelection(cur, data.rows, productKey, selection))}
              // our LabelSelectionBar replaces the kit's count-only phone bar
              css={{ "& [data-testid=bulk-bar]": { display: "none" } }}
            >
              <DataTable.Toolbar>
                <DataTable.Search placeholder={t("inventory.products.searchPlaceholder")} />
                <PhoneFilters
                  filter={filter}
                  categories={categories}
                  onChange={(f) => list.setFilter(f)}
                  groups={groups}
                  stockUnits={stockUnits}
                  onStockUnit={setStockUnit}
                  onExport={() => void exportCsv()}
                />
                <FilterButton filter={filter} categories={categories} onApply={(f) => list.setFilter(f)} />
                <DataTable.Actions hideBelow="md">
                  <TableMenu
                    hidden={hidden}
                    onToggleColumn={toggleColumn}
                    groups={groups}
                    stockUnits={stockUnits}
                    onStockUnit={setStockUnit}
                    onExport={() => void exportCsv()}
                  />
                </DataTable.Actions>
              </DataTable.Toolbar>
              <FilterChips filter={filter} categories={categories} onChange={(f) => list.setFilter(f)} />
              <LabelSelectionBar place="table" count={picked.size} onClear={clearPicks} onPrint={() => setLabeling(true)} />
              <DataTable.Table
                empty={
                  <NoProducts
                    view={view}
                    pharmacy={rx}
                    filtered={!!(filter.query || filter.categoryId || filter.opnameBefore || filter.archived)}
                    onAdd={manage && !filter.archived ? onAdd : undefined}
                    onImport={canImport ? () => setImportOpen(true) : undefined}
                  />
                }
              />
              <LabelSelectionBar place="cards" count={picked.size} onClear={clearPicks} onPrint={() => setLabeling(true)} />
            </DataTable.Root>
            <Pager page={list.page} pageSize={PAGE_SIZE} total={data.total} onPageChange={list.setPage} />
          </>
        )}
      </QueryArea>

      {canImport && <ImportDialog open={importOpen} onOpenChange={setImportOpen} pharmacy={rx} />}
      {printLabels && <BulkLabelDialog products={pickedProducts} open={labeling} onClose={() => setLabeling(false)} onPrinted={clearPicks} />}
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
