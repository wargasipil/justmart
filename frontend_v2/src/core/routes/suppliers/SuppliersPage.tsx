import { Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, icons, PageHeader, SearchInput, SummaryTiles } from "@wargasipil/san-ui-kit";
import { TruckIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { QueryArea } from "../../app/QueryArea";
import { type OptionalColumn, type SupColumn, type SupplierRow, columnsOf } from "./columns";
import { money, PAGE_SIZE, useLang } from "./format";
import { Pager } from "./parts/Pager";
import { TableSkeleton, TilesSkeleton } from "./parts/Skeletons";
import { ArchiveSelected, FilterButton, FilterChips, TableMenu } from "./parts/Toolbar";
import { useBalances, useSupplierList, useSupplierSummary } from "./queries";
import { useSupplierActions } from "./useSupplierActions";

// SuppliersPage is the suppliers list (Inventaris > Pemasok, OWNER +
// PHARMACIST): the header with the count and "Add supplier", tiles (owed,
// open POs, suppliers), the toolbar (server search, Filter, "..."), the
// filter chip, then the open table, paged by the server. A row opens the
// supplier; Pay shows on the rows the shop owes. On phones: cards.
export default function SuppliersPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<ReadonlySet<OptionalColumn>>(new Set());
  const { actions, archiveMany, dialogs, add } = useSupplierActions();

  // The search box drives the request 250 ms after the last key.
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const listQ = useSupplierList({ includeInactive: archived, query, page });
  const summaryQ = useSupplierSummary(archived, query);
  const balancesQ = useBalances();

  const rows = useMemo<SupplierRow[]>(
    () =>
      (listQ.data?.rows ?? []).map((s) => {
        const b = balancesQ.data?.get(s.id);
        return { s, owed: b?.outstanding ?? 0n, open: b?.openPoCount ?? 0 };
      }),
    [listQ.data, balancesQ.data],
  );
  const columns = useMemo(() => columnsOf({ t, actions, hidden, phone }), [t, actions, hidden, phone]);

  const toggle = (c: OptionalColumn) =>
    setHidden((h) => {
      const next = new Set(h);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  const applyArchived = (on: boolean) => {
    setArchived(on);
    setPage(0);
  };

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("inventory.suppliers.title")}</PageHeader.Title>
        <PageHeader.Description>
          {summaryQ.data
            ? t("v2.suppliers.list.description", { count: Number(summaryQ.data.totalSuppliers) })
            : t("v2.suppliers.list.descriptionPlain")}
        </PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={{ value: "add", label: t("inventory.suppliers.addTitle"), icon: <icons.add />, onSelect: add }} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <QueryArea query={balancesQ} skeleton={<TilesSkeleton />}>
        {(balances) => {
          const owing = [...balances.values()].filter((b) => b.outstanding > 0n);
          const owed = owing.reduce((sum, b) => sum + b.outstanding, 0n);
          const open = [...balances.values()].reduce((sum, b) => sum + b.openPoCount, 0);
          return (
            <SummaryTiles.Root mb="5" aria-label={t("v2.suppliers.tile.label")}>
              <SummaryTiles.Tile
                label={t("v2.suppliers.tile.owed")}
                value={money(owed, lang)}
                context={t("v2.suppliers.tile.owedContext", { count: owing.length })}
              />
              <SummaryTiles.Tile label={t("v2.suppliers.tile.open")} value={String(open)} context={t("v2.suppliers.tile.openContext")} />
              {!phone && (
                <SummaryTiles.Tile
                  label={t("inventory.suppliers.summary.total")}
                  value={summaryQ.data ? String(summaryQ.data.totalSuppliers) : "—"}
                  context={archived ? t("v2.suppliers.tile.withArchived") : t("v2.suppliers.tile.activeOnly")}
                />
              )}
            </SummaryTiles.Root>
          );
        }}
      </QueryArea>

      <DataTable.Root<SupplierRow, SupColumn>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.s.id}
        pageSize={PAGE_SIZE}
        selectable={!phone}
        onRowClick={(r) => actions.open(r.s)}
        label={t("inventory.suppliers.title")}
      >
        <DataTable.Toolbar>
          <SearchInput
            size="sm"
            w={{ base: "full", md: "72" }}
            value={search}
            onValueChange={({ value }) => setSearch(value)}
            placeholder={t("inventory.suppliers.searchPlaceholder")}
            aria-label={t("inventory.suppliers.searchPlaceholder")}
          />
          <FilterButton archived={archived} onApply={applyArchived} />
          <DataTable.Actions>
            <DataTable.SelectionInfo />
            <ArchiveSelected onArchive={(ids) => archiveMany(ids.filter((id) => rows.find((r) => r.s.id === id)?.s.active))} />
            {!phone && <TableMenu hidden={hidden} onToggle={toggle} />}
          </DataTable.Actions>
        </DataTable.Toolbar>
        <FilterChips archived={archived} onClear={() => applyArchived(false)} />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <TruckIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{query ? t("common.noResults") : t("v2.suppliers.list.empty")}</EmptyState.Title>
                  <EmptyState.Description>{t("v2.suppliers.list.emptyHint")}</EmptyState.Description>
                  <EmptyState.Actions>
                    <Button colorPalette="brand" onClick={add}>
                      <icons.add />
                      {t("inventory.suppliers.addTitle")}
                    </Button>
                  </EmptyState.Actions>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <Pager page={page} pageSize={PAGE_SIZE} total={listQ.data?.total ?? 0} onPageChange={setPage} />
      {dialogs}
    </AppShell.Page>
  );
}
