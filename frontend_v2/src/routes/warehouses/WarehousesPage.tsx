import { Box, Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, icons, PageHeader, QuickFilter, SearchInput } from "@wargasipil/san-ui-kit";
import { ArrowLeftRightIcon, WarehouseIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { QueryArea } from "../../app/QueryArea";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { Pager } from "../transfers/parts/Pager";
import { useLang } from "../transfers/format";
import { columnsOf, type WhColumn } from "./columns";
import { joinStats, type WarehouseRow } from "./model";
import { PAGE_SIZE, useWarehouseList, useWarehouseStats } from "./queries";
import { useWarehouseActions } from "./useWarehouseActions";

type Status = "active" | "all";

// WarehousesPage is Gudang (OWNER; the kit example's ListView): the header
// with the outline "Pindahkan stok" and the solid "Tambah gudang" (the round +
// on phones, Pindahkan in the top bar's "..."), then one white card: the
// server search, the status chips (Aktif / Semua = archived too), and the
// warehouses with jenis obat, nilai stok and what needs attention (one
// ListWarehouseStats call for the page's ids), paged by the server. A row
// opens the warehouse; Pindahkan stok is its fast button.
export default function WarehousesPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status>("active");
  const [page, setPage] = useState(0);

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const listQ = useWarehouseList({ includeInactive: status === "all", query, page });
  const ids = useMemo(() => (listQ.data?.rows ?? []).map((w) => w.id), [listQ.data]);
  const statsQ = useWarehouseStats(ids);
  const rows = useMemo<WarehouseRow[]>(() => joinStats(listQ.data?.rows ?? [], statsQ.data), [listQ.data, statsQ.data]);
  const { actions, dialogs, add, moveFrom } = useWarehouseActions((id) => rows.find((r) => r.w.id === id)?.stats);
  const columns = useMemo(() => columnsOf({ t, lang, actions, phone }), [t, lang, actions, phone]);
  const k = "v2.warehouses.";

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${k}title`)}</PageHeader.Title>
        <PageHeader.Description>
          {listQ.data ? t(`${k}description`, { n: listQ.data.total }) : t(`${k}descriptionPlain`)}
        </PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions
            main={{ value: "add", label: t(`${k}add`), icon: <icons.add />, onSelect: add }}
            others={[{ value: "move", label: t(`${k}move`), icon: <ArrowLeftRightIcon />, onSelect: () => moveFrom() }]}
          />
        </PageHeader.Actions>
      </PageHeader.Root>

      <DataTable.Root<WarehouseRow, WhColumn>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.w.id}
        pageSize={PAGE_SIZE}
        onRowClick={(r) => actions.open(r.w)}
        label={t(`${k}title`)}
      >
        <DataTable.Toolbar>
          <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "72" }}>
            <SearchInput
              size="sm"
              w="full"
              value={search}
              onValueChange={({ value }) => setSearch(value)}
              placeholder={t(`${k}searchPlaceholder`)}
              aria-label={t(`${k}searchPlaceholder`)}
            />
          </Box>
        </DataTable.Toolbar>
        <QuickFilter
          label={t(`${k}status.label`)}
          value={status}
          onValueChange={({ value }) => {
            setStatus(value as Status);
            setPage(0);
          }}
          items={[
            { value: "active", label: t(`${k}status.active`) },
            { value: "all", label: t(`${k}status.all`) },
          ]}
          mb="3"
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <WarehouseIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{query ? t(`${k}noMatch`) : t(`${k}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${k}emptyHint`)}</EmptyState.Description>
                  <EmptyState.Actions>
                    <Button colorPalette="brand" onClick={add}>
                      <icons.add />
                      {t(`${k}add`)}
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
