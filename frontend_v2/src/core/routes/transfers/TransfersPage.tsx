import { Box, Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, icons, PageHeader, SearchInput } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { ArrowLeftRightIcon, RepeatIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import type { StockTransfer } from "@gen/warehouse_iface/v1/transfer_pb";
import type { TransferRequest } from "@gen/warehouse_iface/v1/transfer_request_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { downloadCsv } from "../../lib/csv";
import { canMoveStock } from "../../lib/roles";
import { ExportMenu } from "../stock/parts/Filters";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { transferColumns, type TrfColumn } from "./columns";
import { transferCsvColumns, transferCsvRow, transfersCsvName } from "./csv";
import { useLang } from "./format";
import { FilterButton, FilterChips, FilterSheet } from "./parts/Filters";
import { Pager } from "./parts/Pager";
import { RequestsEmpty } from "./parts/RequestsEmpty";
import { TransferQuick } from "./parts/TransferQuick";
import type { Period } from "./period";
import { fetchTransfersForExport, PAGE_SIZE, useAllWarehouses, useTransferList, useUserNames } from "./queries";
import { type ReqColumn, requestColumns } from "./requestColumns";
import { useRequestList, useRequestSummary, useTransfersTotal } from "./requestQueries";
import { chipCounts, isQuick, type Quick, quicksFor } from "./requests";
import { useTransferDialog } from "./useTransferDialog";

// TransfersPage is Inventaris > Pindah stok: the header with the solid
// "Pindahkan stok" (the round + on phones), then one white card with the
// server search, the Filter (warehouse + period), the chips and the list,
// newest first, paged by the server. The status chips switch between the
// finished transfers ("Selesai dipindah", owner/admin: ListTransfers is
// theirs) and the transfer REQUESTS by status, with "Perlu persetujuan" (the
// waiting requests this viewer may decide) amber while it holds any. Owner
// and admin start on the transfers; everyone else (cashier, apoteker: they
// can only ask, "Minta stok") on the waiting requests. The chip lives in the
// URL (?q=), so Back returns to it.
export default function TransfersPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manager = canMoveStock(user?.role);
  const [params, setParams] = useSearchParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const warehouses = useAllWarehouses().data ?? [];
  const quicks = quicksFor(manager);
  const asked = params.get("q");
  const quick: Quick = isQuick(asked) && quicks.items.includes(asked) ? asked : quicks.start;
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  const [period, setPeriod] = useState<Period | null>(null);
  const [page, setPage] = useState(0);
  const move = useTransferDialog();

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  // The warehouse in view: "" = every warehouse (the default), else the one picked.
  const warehouseId = picked;
  const showTransfers = quick === "transfers";
  const scope = { warehouseId, query, period };
  const listQ = useTransferList({ warehouseId, query, period, page }, showTransfers);
  const reqQ = useRequestList({ ...scope, quick, page }, !showTransfers);
  const summaryQ = useRequestSummary(scope);
  const totalQ = useTransfersTotal(scope, manager);
  const counts = chipCounts(summaryQ.data, manager ? totalQ.data : undefined);
  const rows = showTransfers ? (listQ.data?.rows ?? []) : [];
  const names = useUserNames(rows.map((r) => r.createdBy)).data;
  const trfColumns = useMemo(() => transferColumns({ t, lang, names, phone }), [t, lang, names, phone]);
  const reqColumns = useMemo(() => requestColumns({ t, lang, phone }), [t, lang, phone]);
  const filters = {
    warehouses,
    warehouseId,
    onWarehouse: (id: string) => {
      setPicked(id);
      setPage(0);
    },
    period,
    onPeriod: (p: Period | null) => {
      setPeriod(p);
      setPage(0);
    },
  };
  const setQuick = (q: Quick) => {
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (q === quicks.start) next.delete("q");
        else next.set("q", q);
        return next;
      },
      { replace: true },
    );
    setPage(0);
  };
  const add = () => move.open(warehouseId || undefined);
  const k = "v2.transfers.";
  const total = showTransfers ? (listQ.data?.total ?? 0) : (reqQ.data?.total ?? 0);
  const filtered = !!query || !!period;

  // Ekspor CSV (the finished transfers only: owner/admin read them): every
  // transfer under the filters on, with what was moved.
  const exportCsv = async () => {
    try {
      const all = await fetchTransfersForExport({ warehouseId, query, period });
      downloadCsv(
        transfersCsvName(),
        all.rows.map((r) => transferCsvRow(r, (id) => all.names.get(id) ?? "")),
        transferCsvColumns(t),
      );
      if (all.capped) notify(t(`${k}exportedCapped`, { n: all.rows.length, total: all.total }), "warning");
      else notify(t(`${k}exported`, { count: all.rows.length }), "success");
    } catch (err) {
      notify.failed({ title: t(`${k}exportFailed`), error: err });
    }
  };
  const exportAction = { value: "export", label: t(`${k}export`), icon: <icons.download aria-hidden />, onSelect: () => void exportCsv() };

  const toolbar = (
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
      <FilterButton {...filters} />
      <FilterSheet {...filters} actions={showTransfers ? [exportAction] : undefined} />
      {showTransfers && (
        <DataTable.Actions hideBelow="md">
          <ExportMenu onExport={() => void exportCsv()} label={t(`${k}more`)} exportLabel={t(`${k}export`)} />
        </DataTable.Actions>
      )}
    </DataTable.Toolbar>
  );
  const chips: ReactNode = (
    <>
      <FilterChips warehouse={warehouses.find((w) => w.id === warehouseId)} period={period} onClearPeriod={() => filters.onPeriod(null)} />
      <TransferQuick items={quicks.items} value={quick} counts={counts} onChange={setQuick} />
    </>
  );

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${k}title`)}</PageHeader.Title>
        <PageHeader.Description>
          {showTransfers && listQ.data ? t(`${k}description`, { n: listQ.data.total }) : t(`${k}descriptionPlain`)}
        </PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions
            main={{ value: "move", label: manager ? t(`${k}move`) : t(`${k}req.new`), icon: <ArrowLeftRightIcon />, onSelect: add }}
          />
        </PageHeader.Actions>
      </PageHeader.Root>

      {showTransfers ? (
        <DataTable.Root<StockTransfer, TrfColumn>
          rows={rows}
          columns={trfColumns}
          rowKey={(r) => r.id}
          pageSize={PAGE_SIZE}
          onRowClick={(r) => navigate(`/inventory/transfers/${r.id}`)}
          label={t(`${k}title`)}
        >
          {toolbar}
          {chips}
          <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
            {() => (
              <DataTable.Table
                empty={
                  <EmptyState.Root size="md">
                    <EmptyState.Indicator>
                      <RepeatIcon />
                    </EmptyState.Indicator>
                    <EmptyState.Title>{filtered ? t(`${k}noMatch`) : t(`${k}empty`)}</EmptyState.Title>
                    <EmptyState.Description>{t(`${k}emptyHint`)}</EmptyState.Description>
                    <EmptyState.Actions>
                      <Button colorPalette="brand" onClick={add}>
                        <ArrowLeftRightIcon />
                        {t(`${k}move`)}
                      </Button>
                    </EmptyState.Actions>
                  </EmptyState.Root>
                }
              />
            )}
          </QueryArea>
        </DataTable.Root>
      ) : (
        <DataTable.Root<TransferRequest, ReqColumn>
          rows={reqQ.data?.rows ?? []}
          columns={reqColumns}
          rowKey={(r) => r.id}
          pageSize={PAGE_SIZE}
          onRowClick={(r) => navigate(`/inventory/transfers/requests/${r.id}`)}
          label={t(`${k}quick.${quick}`)}
        >
          {toolbar}
          {chips}
          <QueryArea query={reqQ} refreshing={reqQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
            {() => <DataTable.Table empty={<RequestsEmpty quick={quick} filtered={filtered} onNew={add} />} />}
          </QueryArea>
        </DataTable.Root>
      )}
      <Pager page={page} pageSize={PAGE_SIZE} total={total} onPageChange={setPage} />
      {move.dialog}
    </AppShell.Page>
  );
}
