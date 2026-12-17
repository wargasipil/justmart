import { Box, HStack, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, type DataTableGroups, EmptyState, icons, PageHeader, QuickFilter, SanSkeleton, SearchInput } from "@wargasipil/san-ui-kit";
import { HandshakeIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import type { PriceAgreement } from "@gen/inventory_iface/v1/price_agreement_pb";

import { QueryArea } from "../../app/QueryArea";
import { Pager } from "../suppliers/parts/Pager";
import { type AgrChip, chipsOf, supplierGroups } from "./model";
import { type AgrColumn, columnsOf } from "./parts/columns";
import { type AgrFilter, FilterButton, FilterChips, PhoneFilters } from "./parts/Toolbar";
import { PAGE_SIZE, todayIso, useAgreementPage, useChipCounts, useProductRefs, useSupplierRefs } from "./queries";
import { useAgreementActions } from "./useAgreementActions";
import { K, useLang } from "./words";

function ListSkeleton() {
  return (
    <Stack gap="4" py="2">
      {Array.from({ length: 6 }, (_, i) => (
        <HStack key={i} gap="3">
          <SanSkeleton shape="line" w="35%" />
          <SanSkeleton shape="line" w="20%" ml="auto" />
          <SanSkeleton shape="line" w="15%" />
        </HStack>
      ))}
    </Stack>
  );
}

// AgreementsPage is Inventaris > Kesepakatan harga (OWNER + PHARMACIST, as
// every PriceAgreementService RPC): the header with the solid "Kesepakatan
// baru" (a round + on phones), then one white card: the server search,
// Filter (supplier, show archived), the filter chips, the status chips
// (Sedang berlaku first) and the table with a heading per supplier, paged by
// the server (headings group the rows of the page). Built from the kit's
// Price agreements example. `?supplier=<id>` opens the list on one supplier.
export default function AgreementsPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AgrFilter>(() => ({ supplierId: params.get("supplier") ?? "", archived: false }));
  const [chip, setChip] = useState<AgrChip>("current");
  const [page, setPage] = useState(0);
  const today = todayIso();

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const f = { query, supplierId: filter.supplierId };
  const listQ = useAgreementPage({ ...f, chip, page });
  const counts = useChipCounts(f, filter.archived);
  const rows = listQ.data?.rows ?? [];
  const products = useProductRefs(useMemo(() => rows.map((a) => a.productId), [rows]));
  const suppliers = useSupplierRefs(useMemo(() => rows.map((a) => a.supplierId), [rows]));

  const names = (a: PriceAgreement) => ({
    product: products.data?.get(a.productId)?.name ?? "—",
    supplier: suppliers.data?.get(a.supplierId)?.name ?? "—",
  });
  const { actions, dialogs } = useAgreementActions(names);
  // Rebuilt each render: the row actions read the names resolved for this page.
  const columns = columnsOf({ t, lang, today, products: products.data, actions, phone });
  const groups = useMemo<DataTableGroups<PriceAgreement>>(() => {
    const nameOf = (id: string) => suppliers.data?.get(id)?.name;
    return {
      of: (a) => a.supplierId,
      order: supplierGroups(rows, nameOf).map((g) => g.id),
      label: (id, list) => {
        const s = suppliers.data?.get(id);
        const vars = { name: s?.name ?? "…", code: s?.code, count: list.length };
        return s?.code ? t(`${K}groupCode`, vars) : t(`${K}group`, vars);
      },
    };
  }, [rows, suppliers.data, t]);

  const applyFilter = (next: AgrFilter) => {
    setFilter(next);
    if (!next.archived && chip === "archived") setChip("current");
    setPage(0);
  };
  const add = () => navigate(`/inventory/price-agreements/new${filter.supplierId ? `?supplier=${filter.supplierId}` : ""}`);

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("inventory.priceAgreements.title")}</PageHeader.Title>
        <PageHeader.Description>{t("inventory.priceAgreements.description")}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={{ value: "add", label: t(`${K}add`), icon: <icons.add />, onSelect: add }} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <DataTable.Root<PriceAgreement, AgrColumn>
        rows={rows}
        columns={columns}
        rowKey={(a) => a.id}
        pageSize={PAGE_SIZE}
        groups={groups}
        onRowClick={(a) => (a.active ? actions.edit(a) : undefined)}
        label={t(`${K}tableLabel`)}
      >
        <DataTable.Toolbar>
          <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "72" }}>
            <SearchInput
              size="sm"
              w="full"
              value={search}
              onValueChange={({ value }) => setSearch(value)}
              placeholder={t("inventory.priceAgreements.searchPlaceholder")}
              aria-label={t("inventory.priceAgreements.searchPlaceholder")}
            />
          </Box>
          <PhoneFilters filter={filter} onChange={applyFilter} />
          <FilterButton filter={filter} onApply={applyFilter} />
        </DataTable.Toolbar>
        <FilterChips filter={filter} onChange={applyFilter} />
        <QuickFilter
          label={t(`${K}quick`)}
          value={chip}
          onValueChange={({ value }) => {
            setChip(value as AgrChip);
            setPage(0);
          }}
          items={chipsOf(filter.archived).map((c) => ({
            value: c,
            label: t(`${K}chip.${c}`),
            count: counts[c],
            tone: c === "ending" && (counts[c] ?? 0) > 0 ? ("action" as const) : undefined,
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<ListSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <HandshakeIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t(`${K}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${K}emptyHint`)}</EmptyState.Description>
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
