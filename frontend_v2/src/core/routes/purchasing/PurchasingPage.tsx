import { Box, Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, notify, PageHeader, QuickFilter, SearchInput } from "@wargasipil/san-ui-kit";
import { ClipboardListIcon, PlusIcon, SparklesIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import type { PurchaseOrder } from "@gen/purchasing_iface/v1/order_pb";

import { QueryArea } from "../../app/QueryArea";
import { purchaseOrderClient, supplierClient } from "../../lib/clients";
import { downloadCsv } from "../reports/csv";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { Pager } from "../transfers/parts/Pager";
import { ordersCsv } from "./model/csv";
import { listWindow, type Period, PERIODS } from "./model/period";
import { chipCounts, type Quick, QUICKS, requestOfQuick, STATE_WORD } from "./model/status";
import { PeriodMenu, PhoneFilters, SupplierChip, SupplierFilter, TableMenu } from "./parts/Filters";
import { columnsOf, type PoColumn } from "./parts/rows";
import { PAGE_SIZE, useChipCounts, usePoList, useSupplierNames } from "./queries";
import { usePoActions } from "./usePoActions";
import { K, LIST, statusText, useLang } from "./words";

const isQuick = (v: string | null): v is Quick => !!v && (QUICKS as readonly string[]).includes(v);
const isPeriod = (v: string | null): v is Period => !!v && (PERIODS as readonly string[]).includes(v);

// PurchasingPage is Inventaris > Restok (OWNER + PHARMACIST; the kit's
// purchases example): the header with "Saran restok" (outline) and the solid
// "Buat PO" (the round + on phones), then one white card: the server search,
// the period and the supplier Filter, "..." (Ekspor CSV), the quick chips with
// their counts ("Perlu tindakan" first and chosen at the start, amber while
// it holds any), the orders newest first, paged by the server. The row's fast
// button follows its state (Kirim / Terima / Terima sisa / Bayar). The
// orders are the active warehouse's (the server scopes them). The chip and
// the period live in the URL (?q=sent&p=year), so Back returns to them.
export default function PurchasingPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const quick: Quick = isQuick(params.get("q")) ? (params.get("q") as Quick) : "action";
  const period: Period = isPeriod(params.get("p")) ? (params.get("p") as Period) : "month";
  const supplierId = params.get("supplier") ?? "";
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

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const listQ = usePoList({ quick, period, supplierId, query, page });
  const countsQ = useChipCounts({ period, supplierId, query });
  const rows = listQ.data?.rows ?? [];
  const suppliers = useSupplierNames(rows.map((r) => r.supplierId)).data;
  const columns = useMemo(() => columnsOf({ t, lang, actions, phone, suppliers }), [t, lang, actions, phone, suppliers]);
  const counts = chipCounts(countsQ.data);

  const exportCsv = async () => {
    try {
      const { status, needsAction } = requestOfQuick(quick);
      const res = await purchaseOrderClient.listPurchaseOrders({
        status,
        needsAction,
        supplierId,
        query,
        dateField: "created",
        ...listWindow(period, needsAction),
        limit: 1000,
      });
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
  const filtered = !!query || !!supplierId;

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
            period={period}
            onPeriod={(p) => setParam("p", p, "month")}
            supplierId={supplierId}
            onSupplier={(id) => setParam("supplier", id, "")}
            onExport={() => void exportCsv()}
          />
          <PeriodMenu period={period} onPeriod={(p) => setParam("p", p, "month")} />
          <SupplierFilter supplierId={supplierId} onSupplier={(id) => setParam("supplier", id, "")} />
          <DataTable.Actions hideBelow="md">
            <TableMenu onExport={() => void exportCsv()} />
          </DataTable.Actions>
        </DataTable.Toolbar>
        <SupplierChip supplierId={supplierId} onSupplier={(id) => setParam("supplier", id, "")} />
        <QuickFilter
          label={t("purchasing.status")}
          value={quick}
          onValueChange={({ value }) => setParam("q", value, "action")}
          items={QUICKS.map((q) => ({
            value: q,
            label: q === "action" ? t(`${K}quick.action`) : t(STATE_WORD[q]),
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
