import { Box, Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, icons, PageHeader, QuickFilter, SearchInput } from "@wargasipil/san-ui-kit";
import { FileTextIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import type { Prescription } from "@gen/prescription_iface/v1/prescription_pb";

import { QueryArea } from "../../../core/app/QueryArea";
import { TableSkeleton } from "../../../core/routes/suppliers/parts/Skeletons";
import { useLang } from "../../../core/routes/suppliers/format";
import { Pager } from "../../../core/routes/transfers/parts/Pager";
import { RX_QUICKS, type RxQuick } from "../../../core/lib/rx";
import { columnsOf, K, type RxColumn } from "./parts/rows";
import { PAGE_SIZE, useRxCounts, useRxList } from "./queries";
import { LIST, useRxActions } from "./useRxActions";

const isQuick = (v: string | null): v is RxQuick => !!v && (RX_QUICKS as readonly string[]).includes(v);

// RxListPage is Resep (pharmacy mode; owner, admin, apoteker): the header
// with the solid "Resep baru" (the round + on phones; roles that may write),
// then one white card: the server search, the quick chips with their counts
// (Aktif first and chosen at the start), the prescriptions newest first,
// paged by the server. Active ones have the fast "Tebus" that opens the
// cashier with the prescription attached. The chip lives in the URL (?q=).
export default function RxListPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const quick: RxQuick = isQuick(params.get("q")) ? (params.get("q") as RxQuick) : "active";
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const actions = useRxActions();

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const listQ = useRxList({ quick, query, page });
  const counts = useRxCounts(query).data ?? {};
  const rows = listQ.data?.rows ?? [];
  const columns = useMemo(() => columnsOf({ t, lang, actions, phone }), [t, lang, actions, phone]);
  const add = { value: "new", label: t(`${K}add`), icon: <icons.add />, onSelect: () => navigate(`${LIST}/new`) };
  const setQuick = (q: string) => {
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (q === "active") next.delete("q");
        else next.set("q", q);
        return next;
      },
      { replace: true },
    );
    setPage(0);
  };

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}description`)}</PageHeader.Description>
        {actions.canWrite && (
          <PageHeader.Actions>
            <AppShell.PageActions main={add} />
          </PageHeader.Actions>
        )}
      </PageHeader.Root>

      <DataTable.Root<Prescription, RxColumn>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.id}
        pageSize={PAGE_SIZE}
        onRowClick={(r) => actions.open(r)}
        label={t(`${K}title`)}
      >
        <DataTable.Toolbar>
          <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "72" }}>
            <SearchInput
              size="sm"
              w="full"
              value={search}
              onValueChange={({ value }) => setSearch(value)}
              placeholder={t(`${K}search`)}
              aria-label={t(`${K}search`)}
            />
          </Box>
        </DataTable.Toolbar>
        <QuickFilter
          label={t(`${K}quick`)}
          value={quick}
          onValueChange={({ value }) => setQuick(value)}
          items={RX_QUICKS.map((q) => ({
            value: q,
            label: t(`${K}status.${q}`),
            count: q === "all" ? undefined : counts[q],
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <FileTextIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{query ? t(`${K}noMatch`) : quick === "active" ? t(`${K}emptyActive`) : t(`${K}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{query ? t(`${K}noMatchHint`) : t(`${K}emptyHint`)}</EmptyState.Description>
                  {!query && actions.canWrite && (
                    <EmptyState.Actions>
                      <Button colorPalette="brand" onClick={add.onSelect}>
                        <icons.add />
                        {add.label}
                      </Button>
                    </EmptyState.Actions>
                  )}
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <Pager page={page} pageSize={PAGE_SIZE} total={listQ.data?.total ?? 0} onPageChange={setPage} />
    </AppShell.Page>
  );
}
