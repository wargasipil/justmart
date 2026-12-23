import { Box, Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, PageHeader, QuickFilter, SearchInput, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../lib/notify";
import { ClipboardListIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { type PeriodPickerProps, PeriodMenu } from "../../app/period/PeriodPicker";
import { QueryArea } from "../../app/QueryArea";
import { CUSTOM, type DayRange, parseRange, setPeriodParams } from "../../lib/period";
import { useUrlParams } from "../../lib/useUrlParams";
import { purchaseOrderClient, supplierClient } from "../../lib/clients";
import { downloadCsv } from "../reports/csv";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { Pager } from "../transfers/parts/Pager";
import { ordersCsv } from "./model/csv";
import { DATE_FIELDS, type DateField, isDateField, isPeriodSel, PERIODS, type PeriodSel } from "./model/period";
import { chipCounts, type Quick, QUICKS, STATE_WORD } from "./model/status";
import { PhoneFilters, SupplierChip, SupplierFilter, TableMenu, type WhoFilterProps } from "./parts/Filters";
import { columnsOf, type PoColumn } from "./parts/rows";
import { filterOf, PAGE_SIZE, useChipCounts, usePoList, useSupplierNames } from "./queries";
import { usePoActions } from "./usePoActions";
import { K, LIST, statusText, useLang } from "./words";

const isQuick = (v: string | null): v is Quick => !!v && (QUICKS as readonly string[]).includes(v);

// PurchasingPage is Inventaris > Restok (OWNER + PHARMACIST; the kit's
// purchases example): the header with "Saran restok" (outline) and the solid
// "Buat PO" (the round + on phones), then one white card: the server search,
// the period and the supplier Filter, "..." (Ekspor CSV), the quick chips with
// their counts ("Perlu tindakan" first and chosen at the start, amber while
// it holds any), the orders newest first, paged by the server. The row's fast
// button follows its state (Kirim / Terima / Terima sisa / Bayar). The
// orders are the active warehouse's (the server scopes them). The chip and
// the period live in the URL (?q=sent&p=year), so Back returns to them.
// The period reads the day an order was made or the day goods came in
// (?d=received) and may be a range of one's own (?p=custom&from=&to=); Filter
// holds the supplier and the pabrik (?supplier= &maker=). "Semua" lists
// every state; a search that finds nothing under the chip and period on
// offers to look in every state and all time.
export default function PurchasingPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useUrlParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const quick: Quick = isQuick(params.get("q")) ? (params.get("q") as Quick) : "action";
  const period: PeriodSel = isPeriodSel(params.get("p")) ? (params.get("p") as PeriodSel) : "month";
  const range: DayRange | null = period === CUSTOM ? parseRange(params.get("from"), params.get("to")) : null;
  const dateField: DateField = isDateField(params.get("d")) ? (params.get("d") as DateField) : "created";
  const supplierId = params.get("supplier") ?? "";
  const manufacturerId = params.get("maker") ?? "";
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const { actions, dialogs } = usePoActions();

  const setParam = (key: string, value: string, fallback: string) => {
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === fallback) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
    setPage(0);
  };
  const setPeriod = (value: string, r?: DayRange | null) => {
    setParams((p) => setPeriodParams(p, "p", value, "month", r), { replace: true });
    setPage(0);
  };
  const seeEverything = () => {
    setParams(
      (p) => {
        const next = setPeriodParams(p, "p", "all", "month");
        next.set("q", "all");
        return next;
      },
      { replace: true },
    );
    setPage(0);
  };

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const opts = { quick, period, range, dateField, supplierId, manufacturerId, query };
  const listQ = usePoList({ ...opts, page });
  const countsQ = useChipCounts({ period, range, dateField, supplierId, manufacturerId, query });
  const rows = listQ.data?.rows ?? [];
  const suppliers = useSupplierNames(rows.map((r) => r.supplierId)).data;
  const columns = useMemo(() => columnsOf({ t, lang, actions, phone, suppliers }), [t, lang, actions, phone, suppliers]);
  const counts = chipCounts(countsQ.data);

  const exportCsv = async () => {
    try {
      const res = await purchaseOrderClient.listPurchaseOrders({ ...filterOf(opts), limit: 1000 });
      const ids = [...new Set(res.orders.map((o) => o.supplierId))];
      const sup = ids.length ? new Map((await supplierClient.resolveSuppliers({ ids })).suppliers.map((s) => [s.id, s.name])) : new Map<string, string>();
      const text = ordersCsv(
        res.orders.map((o) => ({ ...o, supplier: sup.get(o.supplierId) ?? "", warehouse: o.warehouseName, status: statusText(t, o) })),
        [
          t("purchasing.poNo"),
          t("purchasing.created"),
          t("purchasing.supplier"),
          t("purchasing.warehouse"),
          t("purchasing.status"),
          t("purchasing.invoiceNo"),
          t("purchasing.dueAt"),
          t("purchasing.total"),
          t("purchasing.paid"),
          t("purchasing.outstanding"),
        ],
      );
      downloadCsv(`restok-${quick}.csv`, text);
      notify(t(`${K}exported`, { n: res.orders.length }), "success");
    } catch (err) {
      notify.failed({ title: t(`${K}exportFailed`), error: err });
    }
  };

  const add = { value: "new", label: t(`${K}new`), icon: <PlusIcon />, onSelect: () => navigate(`${LIST}/new`) };
  const restock = { value: "restock", label: t(`${K}restock`), icon: <SparklesIcon />, onSelect: () => navigate(`${LIST}/new?suggest=1`) };
  const filtered = !!query || !!supplierId || !!manufacturerId;
  const who: WhoFilterProps = {
    supplierId,
    onSupplier: (id) => setParam("supplier", id, ""),
    manufacturerId,
    onManufacturer: (id) => setParam("maker", id, ""),
  };
  const periodProps: PeriodPickerProps = {
    label: t(`${K}filter.period`),
    presets: PERIODS.map((p) => ({ value: p, label: t(`${K}filter.p.${p}`) })),
    value: period,
    range,
    onPreset: (v) => setPeriod(v),
    onRange: (r) => setPeriod(CUSTOM, r),
    field: {
      label: t(`${K}filter.dateField`),
      options: DATE_FIELDS.map((d) => ({ value: d, label: t(`${K}filter.d.${d}`) })),
      value: dateField,
      onChange: (v) => setParam("d", v, "created"),
    },
    max: todayOf(),
  };
  // widen: a search found nothing under this chip / period; every state and
  // all time may hold it.
  const widen = !!query && rows.length === 0 && (quick !== "all" || period !== "all");

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t("purchasing.title")}</PageHeader.Title>
        <PageHeader.Description>{t("purchasing.description")}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={add} others={[restock]} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <DataTable.Root<PurchaseOrder, PoColumn>
        rows={rows}
        columns={columns}
        rowKey={(o) => o.id}
        pageSize={PAGE_SIZE}
        onRowClick={(o) => actions.open(o)}
        label={t("purchasing.po")}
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
          <PhoneFilters
            period={periodProps}
            periodOn={period !== "month" || dateField !== "created"}
            onResetPeriod={() => {
              setPeriod("month");
              setParam("d", "created", "created");
            }}
            {...who}
            onExport={() => void exportCsv()}
          />
          <PeriodMenu {...periodProps} />
          <SupplierFilter {...who} />
          <DataTable.Actions hideBelow="md">
            <TableMenu onExport={() => void exportCsv()} />
          </DataTable.Actions>
        </DataTable.Toolbar>
        <SupplierChip {...who} />
        <QuickFilter
          label={t("purchasing.status")}
          value={quick}
          onValueChange={({ value }) => setParam("q", value, "action")}
          items={QUICKS.map((q) => ({
            value: q,
            label: q === "action" || q === "all" ? t(`${K}quick.${q}`) : t(STATE_WORD[q]),
            count: counts[q],
            tone: q === "action" && counts.action > 0 ? "action" : "plain",
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <ClipboardListIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{filtered ? t(`${K}noMatch`) : quick === "action" ? t(`${K}emptyAction`) : t(`${K}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${K}emptyHint`)}</EmptyState.Description>
                  {widen && (
                    <EmptyState.Actions>
                      <Button variant="outline" onClick={seeEverything} data-testid="search-everywhere">
                        {t(`${K}searchEverywhere`)}
                      </Button>
                    </EmptyState.Actions>
                  )}
                  {!filtered && (
                    <EmptyState.Actions>
                      <Button colorPalette="brand" onClick={add.onSelect}>
                        <PlusIcon />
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
      {dialogs}
    </AppShell.Page>
  );
}
