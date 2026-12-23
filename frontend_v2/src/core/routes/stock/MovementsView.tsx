import { Box, useBreakpointValue } from "@chakra-ui/react";
import { DataTable, EmptyState, icons, SearchInput, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { ArrowLeftRightIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { StockMovement } from "@gen/inventory_iface/v1/stock_pb";

import { type PeriodPickerProps, PeriodMenu, PeriodSheetSections } from "../../app/period/PeriodPicker";
import { QueryArea } from "../../app/QueryArea";
import { CUSTOM } from "../../lib/period";
import { downloadCsv } from "../../lib/csv";
import type { StockViewProps } from "./BatchesView";
import { dayMonth, num, useLang } from "./format";
import { dayKey, isToday, type KindFilter, kindFilters, type Period, periods } from "./model/movements";
import { movementCsvColumns, movementCsvRow, movementsCsvName } from "./model/movementsCsv";
import { fetchMovementsForExport, type MovementFilter, useMovements } from "./queries";
import { type Chip, ExportMenu, FilterChips, type FilterGroup, FilterMenu, PhoneFilters } from "./parts/Filters";
import { type MovColumn, movementColumns } from "./parts/movementColumns";
import { TableSkeleton } from "./parts/Skeleton";
import { ServerPager, WarehousePicker } from "./parts/Toolbar";

// MovementsView is the Mutasi stok list (kit stock example MovementsView):
// the search, the warehouse, the period (quick choices or Pilih tanggal: a
// from–to range on the shared PeriodMenu), Filter (type), the chips of the
// filters on and the open table, newest first, paged by the server (the
// warehouse is sent explicitly). A row opens the product's movements. Phones:
// cards under a heading per day; period, type and warehouse fold into one
// filter button.
export function MovementsView({ warehouseId, picker, pageSize, panel, frame, startPeriod = "today" }: StockViewProps & { startPeriod?: Period }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<MovementFilter>({ query: "", kind: null, period: startPeriod, range: null });
  const [page, setPage] = useState(1);

  useEffect(() => {
    const h = setTimeout(() => {
      setFilter((f) => (f.query === search.trim() ? f : { ...f, query: search.trim() }));
      setPage(1);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);
  useEffect(() => setPage(1), [warehouseId]);

  const listQ = useMovements(warehouseId, filter, page, pageSize);
  const rows = listQ.data?.rows ?? [];
  const columns = useMemo(() => movementColumns({ t, lang, phone }), [t, lang, phone]);
  const groups = useMemo(
    () =>
      phone
        ? {
            of: (m: StockMovement) => dayKey(m.createdAt),
            label: (key: string, list: readonly StockMovement[]) => {
              const vars = { date: dayMonth(list[0]!.createdAt, lang), n: num(list.length, lang) };
              return isToday(key) ? t("v2.stock.mov.groupToday", vars) : t("v2.stock.mov.group", vars);
            },
          }
        : undefined,
    [phone, t, lang],
  );

  const set = (part: Partial<MovementFilter>) => {
    setFilter((f) => ({ ...f, ...part }));
    setPage(1);
  };
  const kindName = (k: KindFilter) => (k === "adjustment" ? t("v2.stock.kindFilter.adjustment") : t(`v2.stock.kind.${k}`));
  const kindGroup: FilterGroup = {
    name: t("v2.stock.mov.kind"),
    value: filter.kind ?? "",
    options: kindFilters.map((k) => ({ value: k, label: kindName(k) })),
    onChange: (v) => set({ kind: (v as KindFilter | null) ?? null }),
  };
  const periodProps: PeriodPickerProps = {
    label: t("v2.stock.mov.period"),
    presets: periods.map((p) => ({ value: p, label: t(`v2.stock.period.${p}`) })),
    value: filter.period,
    range: filter.range,
    onPreset: (v) => set({ period: v as Period, range: null }),
    onRange: (r) => set({ period: CUSTOM, range: r }),
    max: todayOf(),
  };
  const chips: Chip[] = filter.kind
    ? [{ key: "k", label: t("v2.stock.mov.chipKind", { value: kindName(filter.kind) }), onRemove: () => set({ kind: null }) }]
    : [];
  const sheetGroups = [...(picker?.many ? [picker.group] : []), kindGroup];

  // Ekspor CSV: every movement under the filters on (all pages, not the page).
  const exportCsv = async () => {
    try {
      const all = await fetchMovementsForExport(warehouseId, filter);
      downloadCsv(
        movementsCsvName(all.rows[0]?.warehouseName ?? ""),
        all.rows.map((m) => movementCsvRow(m, (k) => t(`v2.stock.kind.${k}`))),
        movementCsvColumns(t),
      );
      if (all.capped) notify(t("v2.stock.mov.exportedCapped", { n: all.rows.length, total: all.total }), "warning");
      else notify(t("v2.stock.mov.exported", { count: all.rows.length }), "success");
    } catch (err) {
      notify.failed({ title: t("v2.stock.mov.exportFailed"), error: err });
    }
  };

  const body = (
    <>
      <DataTable.Root<StockMovement, MovColumn>
        rows={rows}
        columns={columns}
        rowKey={(m) => m.id}
        pageSize={pageSize}
        groups={groups}
        onRowClick={(m) => m.productId && navigate(`/products/${m.productId}?tab=movements`)}
        label={t("v2.stock.mov.label")}
        surface={panel ? "plain" : undefined}
        size={panel ? "sm" : undefined}
        data-testid="movement-list"
      >
        <DataTable.Toolbar>
          <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "72" }}>
            <SearchInput
              size="sm"
              w="full"
              value={search}
              onValueChange={({ value }) => setSearch(value)}
              placeholder={t("v2.stock.mov.search")}
              aria-label={t("v2.stock.mov.search")}
            />
          </Box>
          <PhoneFilters
            groups={sheetGroups}
            count={chips.length + (filter.period === startPeriod ? 0 : 1)}
            onReset={() => set({ kind: null, period: startPeriod, range: null })}
            actions={[{ value: "export", label: t("v2.stock.mov.export"), icon: <icons.download aria-hidden />, onSelect: () => void exportCsv() }]}
          >
            <PeriodSheetSections {...periodProps} />
          </PhoneFilters>
          {picker && <WarehousePicker group={picker.group} many={picker.many} />}
          <PeriodMenu {...periodProps} />
          <FilterMenu groups={[kindGroup]} on={chips.length} />
          <DataTable.Actions hideBelow="md">
            <ExportMenu onExport={() => void exportCsv()} label={t("v2.stock.mov.more")} exportLabel={t("v2.stock.mov.export")} />
          </DataTable.Actions>
        </DataTable.Toolbar>
        <FilterChips chips={chips} onClear={() => set({ kind: null })} />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <ArrowLeftRightIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t("v2.stock.mov.empty")}</EmptyState.Title>
                  <EmptyState.Description>{t("v2.stock.mov.emptyHint")}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <ServerPager page={page} pageSize={pageSize} total={listQ.data?.total ?? 0} onPageChange={setPage} />
    </>
  );
  return <>{frame(listQ.data?.total, body)}</>;
}
