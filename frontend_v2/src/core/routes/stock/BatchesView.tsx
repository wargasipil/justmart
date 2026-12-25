import { Box, useBreakpointValue } from "@chakra-ui/react";
import { DataTable, EmptyState, QuickFilter, SearchInput, todayOf } from "@wargasipil/san-ui-kit";
import { BoxesIcon } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { type PeriodPickerProps, PeriodMenu, PeriodSheetSections } from "../../app/period/PeriodPicker";
import { QueryArea } from "../../app/QueryArea";
import { appLang } from "../../lib/i18n";
import { CUSTOM, rangeText } from "../../lib/period";
import { useAuth } from "../../lib/auth";
import { canManageProducts } from "../../lib/roles";
import { useLang } from "./format";
import { ANY_DATE, BATCH_DATE_FIELDS, type BatchDateField, datesOn, noDates } from "./model/batchDates";
import { type Quick, quicks } from "./model/expiry";
import { type BatchFilter, useBatches, useFilterChoices, useManufacturerRefs, useProductRefs, useQuickCounts, useSupplierRefs } from "./queries";
import { type BatchActions, type BatchRow, type BatColumn, batchColumns } from "./parts/batchColumns";
import { AdjustDialog, type AdjustTarget } from "./parts/AdjustDialog";
import { ExpiryDialog } from "../productDetail/parts/ExpiryDialog";
import { DisposeDialog, type DisposeTarget } from "./parts/DisposeDialog";
import { type Chip, FilterChips, type FilterGroup, FilterMenu, PhoneFilters } from "./parts/Filters";
import { TableSkeleton } from "./parts/Skeleton";
import { ServerPager, WarehousePicker } from "./parts/Toolbar";
import { PickBar, useLongPress, usePicking } from "../supplierReturns/parts/Picking";

export interface StockViewProps {
  // the warehouse to show ("" = the active one) and its name (dialogs).
  warehouseId: string;
  warehouseName: string;
  // the page's warehouse picker (none inside a warehouse's panel).
  picker?: { group: FilterGroup; many: boolean };
  pageSize: number;
  // panel: inside a white DetailPage panel (plain table, no own card).
  panel?: boolean;
  // frame wraps the list (page header or panel) and gets the total.
  frame(total: number | undefined, body: ReactNode): ReactNode;
}

export const noFilter: BatchFilter = { query: "", supplierId: "", manufacturerId: "", dates: noDates };

// BatchesView is the Batch list (kit stock example BatchesView): the search,
// the date filter (Semua tanggal, or a from-to range on the day a lot came
// in or on its expiry, beside the expiry chips),
// the warehouse, Filter (supplier, pabrik), the chips of what needs action
// with their counts and the open table, the nearest expiry first, paged by
// the server. Expired lots get the fast Musnahkan. A row opens the product's
// Batch tab. Phones: the chips become one status button, the filters one
// filter button, rows become cards.
export function BatchesView({ warehouseId, warehouseName, picker, pageSize, panel, frame }: StockViewProps) {
  const { t, i18n } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canWrite = canManageProducts(user?.role);
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BatchFilter>(noFilter);
  const [quick, setQuick] = useState<Quick>("action");
  const [page, setPage] = useState(1);
  const [disposing, setDisposing] = useState<DisposeTarget | null>(null);
  const [expiryOf, setExpiryOf] = useState<BatchRow | null>(null);
  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null);

  useEffect(() => {
    const h = setTimeout(() => {
      setFilter((f) => (f.query === search.trim() ? f : { ...f, query: search.trim() }));
      setPage(1);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);
  useEffect(() => setPage(1), [warehouseId]);

  const listQ = useBatches(warehouseId, filter, quick, page, pageSize);
  const counts = useQuickCounts(warehouseId, filter);
  const choices = useFilterChoices(true).data;
  const batches = listQ.data?.rows ?? [];
  const products = useProductRefs(batches.map((b) => b.productId));
  const suppliers = useSupplierRefs(batches.map((b) => b.supplierId));
  const makers = useManufacturerRefs(batches.map((b) => b.manufacturerId));
  const rows = useMemo<BatchRow[]>(
    () =>
      batches.map((b) => ({
        b,
        product: products?.get(b.productId)?.name ?? "…",
        sku: products?.get(b.productId)?.sku ?? "",
        supplier: suppliers?.get(b.supplierId)?.name ?? "",
        manufacturer: makers?.get(b.manufacturerId)?.name ?? "",
      })),
    [batches, products, suppliers, makers],
  );
  // Retur ke pemasok (card RT2): pick lots across pages; a phone starts
  // picking with a long press on a card.
  // ?pick=return: "Retur baru" from the returns list opens the page picking.
  const [params] = useSearchParams();
  const pick = usePicking(warehouseId, params.get("pick") === "return");
  const { startReturn, toggle, setPicking } = pick;
  const longPress = useLongPress((id) => {
    const r = rows.find((x) => x.b.id === id);
    if (!r) return;
    setPicking(true);
    if (!pick.picked.has(id)) toggle(r);
  });
  const selecting = canWrite && (!phone || pick.picking);
  const actions = useMemo<BatchActions>(
    () => ({
      returnTo: (r) => startReturn([r]),
      dispose: (r) =>
        setDisposing({
          b: r.b,
          productName: r.product,
          warehouseId,
          warehouseName,
        }),
      adjust: (r) =>
        setAdjusting({
          warehouseId,
          warehouseName,
          productId: r.b.productId,
          productName: r.product,
          unit: r.b.units.find((u) => u.isBase)?.name ?? "",
          batch: r.b,
        }),
      editExpiry: (r) => setExpiryOf(r),
      open: (r) => navigate(`/products/${r.b.productId}?tab=batches`),
    }),
    [navigate, warehouseId, warehouseName, startReturn],
  );
  const onRow = (r: BatchRow) => {
    if (longPress.consume()) return;
    if (phone && pick.picking) toggle(r);
    else actions.open(r);
  };
  const bar = (place: "table" | "cards") => (
    <PickBar
      place={place}
      rows={pick.rows}
      onClear={pick.clear}
      onReturn={() => startReturn(pick.rows)}
      onDispose={() => {
        const r = pick.rows[0];
        if (r)
          setDisposing({
            b: r.b,
            productName: r.product,
            warehouseId,
            warehouseName,
          });
      }}
    />
  );
  const columns = useMemo(() => batchColumns({ t, lang, actions, phone, canWrite }), [t, lang, actions, phone, canWrite]);

  const set = (part: Partial<BatchFilter>) => {
    setFilter((f) => ({ ...f, ...part }));
    setPage(1);
  };
  const nameOf = (list: readonly { value: string; label: string }[] | undefined, id: string) => list?.find((o) => o.value === id)?.label ?? "…";
  const groups: FilterGroup[] = [
    { name: t("v2.stock.bat.supplier"), value: filter.supplierId, options: choices?.suppliers ?? [], onChange: (v) => set({ supplierId: v ?? "" }) },
    { name: t("v2.stock.bat.manufacturer"), value: filter.manufacturerId, options: choices?.manufacturers ?? [], onChange: (v) => set({ manufacturerId: v ?? "" }) },
  ];
  const chips: Chip[] = [];
  if (filter.supplierId) {
    const value = nameOf(choices?.suppliers, filter.supplierId);
    chips.push({ key: "s", label: t("v2.stock.bat.chipSupplier", { value }), onRemove: () => set({ supplierId: "" }) });
  }
  if (filter.manufacturerId) {
    const value = nameOf(choices?.manufacturers, filter.manufacturerId);
    chips.push({ key: "m", label: t("v2.stock.bat.chipManufacturer", { value }), onRemove: () => set({ manufacturerId: "" }) });
  }
  const dates = filter.dates;
  const fieldName = (f: BatchDateField) => t(`v2.stock.bat.date.${f}`);
  if (datesOn(dates)) {
    const value = rangeText(dates.range!, appLang(i18n.language));
    chips.push({ key: "d", label: `${fieldName(dates.field)}: ${value}`, onRemove: () => set({ dates: { ...dates, on: ANY_DATE, range: null } }) });
  }
  const periodProps: PeriodPickerProps = {
    label: t("v2.stock.bat.date.label"),
    presets: [{ value: ANY_DATE, label: t("v2.period.anyDate") }],
    value: datesOn(dates) ? CUSTOM : ANY_DATE,
    range: dates.range,
    onPreset: () => set({ dates: { ...dates, on: ANY_DATE, range: null } }),
    onRange: (r) => set({ dates: { ...dates, on: CUSTOM, range: r } }),
    field: {
      label: t("v2.stock.bat.date.field"),
      options: BATCH_DATE_FIELDS.map((f) => ({ value: f, label: fieldName(f) })),
      value: dates.field,
      onChange: (v) => set({ dates: { ...dates, field: v as BatchDateField } }),
    },
    // a lot comes in today at the latest; an expiry lies ahead.
    max: dates.field === "received" ? todayOf() : null,
    offValue: ANY_DATE,
    testId: "batch-date",
  };
  const clear = () => set({ supplierId: "", manufacturerId: "", dates: { ...dates, on: ANY_DATE, range: null } });
  const sheetGroups = picker?.many ? [picker.group, ...groups] : groups;

  const body = (
    <>
      <DataTable.Root<BatchRow, BatColumn>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.b.id}
        pageSize={pageSize}
        onRowClick={onRow}
        label={t("v2.stock.bat.label")}
        surface={panel ? "plain" : undefined}
        size={panel ? "sm" : undefined}
        data-testid="batch-list"
        selectable={selecting}
        selection={pick.keys}
        onSelectionChange={({ selection }) => pick.onTable(rows, selection)}
        // our PickBar replaces the kit's count-only phone bar
        css={{ "& [data-testid=bulk-bar]": { display: "none" } }}
        {...(phone && canWrite ? longPress.handlers : {})}
      >
        <DataTable.Toolbar>
          <Box flex={{ base: "1", md: "none" }} minW="0" w={{ base: "auto", md: "72" }}>
            <SearchInput
              size="sm"
              w="full"
              value={search}
              onValueChange={({ value }) => setSearch(value)}
              placeholder={t("v2.stock.bat.search")}
              aria-label={t("v2.stock.bat.search")}
            />
          </Box>
          <PhoneFilters groups={sheetGroups} count={chips.length} onReset={clear}>
            <PeriodSheetSections {...periodProps} testId="sheet-batch-date" />
          </PhoneFilters>
          {picker && <WarehousePicker group={picker.group} many={picker.many} />}
          <PeriodMenu {...periodProps} />
          <FilterMenu groups={groups} on={chips.length - (datesOn(dates) ? 1 : 0)} />
        </DataTable.Toolbar>
        <FilterChips chips={chips} onClear={clear} />
        <QuickFilter
          label={t("v2.stock.bat.quick")}
          value={quick}
          onValueChange={({ value }) => {
            setQuick(value as Quick);
            setPage(1);
          }}
          items={quicks.map((q) => ({
            value: q,
            label: t(`v2.stock.bat.q.${q}`),
            count: counts[q],
            tone: q !== "all" && (counts[q] ?? 0) > 0 ? "action" : "plain",
          }))}
        />
        {bar("table")}
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Indicator>
                    <BoxesIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{t("v2.stock.bat.empty")}</EmptyState.Title>
                  <EmptyState.Description>{t("v2.stock.bat.emptyHint")}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
        {bar("cards")}
      </DataTable.Root>
      <ServerPager page={page} pageSize={pageSize} total={listQ.data?.total ?? 0} onPageChange={setPage} />
      <DisposeDialog target={disposing} onClose={() => setDisposing(null)} />
      <AdjustDialog target={adjusting} onClose={() => setAdjusting(null)} />
      {canWrite && <ExpiryDialog batch={expiryOf?.b ?? null} productName={expiryOf?.product ?? ""} onClose={() => setExpiryOf(null)} />}
    </>
  );
  return <>{frame(counts.all, body)}</>;
}
