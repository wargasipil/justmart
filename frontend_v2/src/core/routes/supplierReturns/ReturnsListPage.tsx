import { Box, Button, chakra, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, type Column, DataTable, EmptyState, PageHeader, QuickFilter, SearchInput, StatusBadge, todayOf } from "@wargasipil/san-ui-kit";
import { PlusIcon, Undo2Icon } from "lucide-react";
import type { TFunction } from "i18next";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { PurchaseReturn } from "@gen/purchasing_iface/v1/return_pb";

import { type PeriodPickerProps, PeriodMenu, PeriodSheetSections } from "../../app/period/PeriodPicker";
import { QueryArea } from "../../app/QueryArea";
import { CUSTOM, type DayRange, parseRange, setPeriodParams } from "../../lib/period";
import { useUrlParams } from "../../lib/useUrlParams";
import { isPeriodSel, PERIODS, type PeriodSel, windowOf } from "../purchasing/model/period";
import { type Chip, FilterChips, type FilterGroup, FilterMenu, PhoneFilters } from "../stock/parts/Filters";
import { useFilterChoices } from "../stock/queries";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { Pager } from "../transfers/parts/Pager";
import { isQuick, type Quick, QUICKS, statusKey } from "./model";
import { PAGE_SIZE, useReturnList, useReturnSummary } from "./queries";
import { K, LIST, money, statusText, unixDate, useLang } from "./words";

type Col = "no" | "supplier" | "date" | "items" | "value" | "open" | "status";

// hintOf: the short line under a return's status (S4).
export function hintOf(t: TFunction, r: PurchaseReturn, lang: "id" | "en"): string {
  const k = statusKey(r.status);
  if (k === "prepared") return t(`${K}hint.prepared`);
  if (k === "cancelled") return t(`${K}hint.cancelled`);
  if (k === "sent")
    return r.overdue
      ? t(`${K}hint.late`)
      : t(`${K}hint.sent`, {
          date: unixDate(r.sentAt, lang).replace(/ \d{4}$/, ""),
        });
  const parts: string[] = [];
  if (r.refundedAmount > 0n) parts.push(t(`${K}hint.doneRefund`, { amount: money(r.refundedAmount, lang) }));
  if (r.creditAmount > 0n) parts.push(t(`${K}hint.doneCredit`, { amount: money(r.creditAmount, lang) }));
  if (r.billAmount > 0n) parts.push(t(`${K}hint.doneBill`, { amount: money(r.billAmount, lang) }));
  if (r.replacedAmount > 0n) parts.push(t(`${K}hint.doneReplace`, { amount: money(r.replacedAmount, lang) }));
  if (r.lossAmount > 0n) parts.push(t(`${K}hint.doneLoss`, { amount: money(r.lossAmount, lang) }));
  return parts.join(" ") || t(`${K}hint.done`, { date: unixDate(r.doneAt, lang) });
}

function StatusCell({ r }: { r: PurchaseReturn }) {
  const { t } = useTranslation();
  const lang = useLang();
  const st = statusText(t, r);
  return (
    <Stack gap="0.5" align="flex-start">
      <StatusBadge status={st.tone} size="sm" label={st.label} data-overdue={r.overdue ? "" : undefined} />
      <chakra.span textStyle="xs" color="ink.muted">
        {hintOf(t, r, lang)}
      </chakra.span>
    </Stack>
  );
}

function columnsOf(t: TFunction, lang: "id" | "en", phone: boolean): Column<PurchaseReturn, Col>[] {
  const c = (k: string) => t(`${K}col.${k}`);
  const open = (r: PurchaseReturn) => (r.openAmount > 0n && statusKey(r.status) !== "cancelled" ? money(r.openAmount, lang) : "–");
  if (phone) {
    return [
      {
        key: "supplier",
        header: c("supplier"),
        sortable: false,
        cell: (r) => (
          <Stack as="span" gap="0">
            <chakra.span fontWeight="semibold">{r.supplierName || "—"}</chakra.span>
            <chakra.span textStyle="xs" color="ink.muted">
              <chakra.span fontFamily="mono">{r.returnNo}</chakra.span> · {unixDate(r.createdAt, lang).replace(/ \d{4}$/, "")} ·{" "}
              {t(`${K}itemsCount`, { count: r.lineCount })}
            </chakra.span>
            <chakra.span textStyle="xs" color="ink.muted">
              {hintOf(t, r, lang)}
            </chakra.span>
          </Stack>
        ),
        card: "title",
      },
      {
        key: "status",
        header: c("status"),
        sortable: false,
        cell: (r) => {
          const st = statusText(t, r);
          return <StatusBadge status={st.tone} size="sm" label={st.label} />;
        },
        card: "badge",
      },
      {
        key: "open",
        header: c("open"),
        sortable: false,
        numeric: true,
        cell: (r) => (r.openAmount > 0n ? money(r.openAmount, lang) : money(r.refundAmount, lang)),
        card: "value",
      },
    ];
  }
  return [
    {
      key: "no",
      header: c("no"),
      sortable: false,
      cell: (r) => (
        <chakra.span color="brand.fg" fontWeight="semibold" fontFamily="mono">
          {r.returnNo}
        </chakra.span>
      ),
      card: "title",
    },
    {
      key: "supplier",
      header: c("supplier"),
      sortable: false,
      cell: (r) => r.supplierName || "—",
    },
    {
      key: "date",
      header: c("date"),
      sortable: false,
      cell: (r) => unixDate(r.createdAt, lang).replace(/ \d{4}$/, ""),
    },
    {
      key: "items",
      header: c("items"),
      sortable: false,
      cell: (r) => t(`${K}itemsCount`, { count: r.lineCount }),
    },
    {
      key: "value",
      header: c("value"),
      sortable: false,
      numeric: true,
      cell: (r) => money(r.refundAmount, lang),
    },
    {
      key: "open",
      header: c("open"),
      sortable: false,
      numeric: true,
      cell: open,
    },
    {
      key: "status",
      header: c("status"),
      sortable: false,
      cell: (r) => <StatusCell r={r} />,
    },
  ];
}

// ReturnsListPage is Inventori > Retur ke pemasok (S4, ret_4.png): one white
// card with the search, Periode and Filter (supplier), the chips Perlu
// tindakan (default: Disiapkan + Dikirim with something open) / Disiapkan /
// Dikirim / Selesai / Batal / Semua with their counts, the returns newest
// first, paged by the server. A return open 14 days after it was sent is
// red ("Dikirim · 17 hari"). "Retur baru" opens the Batch page to pick lots.
// Phones: search + filter, ONE status button, cards with the open amount,
// the round +.
export default function ReturnsListPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useUrlParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const quick: Quick = isQuick(params.get("q")) ? (params.get("q") as Quick) : "action";
  const period: PeriodSel = isPeriodSel(params.get("p")) ? (params.get("p") as PeriodSel) : "all";
  const range: DayRange | null = period === CUSTOM ? parseRange(params.get("from"), params.get("to")) : null;
  const supplierId = params.get("supplier") ?? "";
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);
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
    setParams((p) => setPeriodParams(p, "p", value, "all", r), {
      replace: true,
    });
    setPage(0);
  };

  const win = windowOf(period, range);
  const opts = {
    quick,
    query,
    supplierId,
    fromUnix: win.fromUnix,
    toUnix: win.toUnix,
  };
  const listQ = useReturnList(opts, page);
  const sumQ = useReturnSummary({
    query,
    supplierId,
    fromUnix: win.fromUnix,
    toUnix: win.toUnix,
  });
  const s = sumQ.data;
  const counts: Record<Quick, number | undefined> = {
    action: s?.needsAction,
    prepared: s?.prepared,
    sent: s?.sent,
    done: s?.done,
    cancelled: s?.cancelled,
    all: s?.all,
  };
  const columns = useMemo(() => columnsOf(t, lang, phone), [t, lang, phone]);
  const choices = useFilterChoices(true).data;
  const supplierName = choices?.suppliers.find((x) => x.value === supplierId)?.label ?? "…";
  const groups: FilterGroup[] = [
    {
      name: t(`${K}filter.supplier`),
      value: supplierId,
      options: choices?.suppliers ?? [],
      onChange: (v) => setParam("supplier", v ?? "", ""),
    },
  ];
  const chips: Chip[] = supplierId
    ? [
        {
          key: "s",
          label: t(`${K}filter.chipSupplier`, { value: supplierName }),
          onRemove: () => setParam("supplier", "", ""),
        },
      ]
    : [];
  const periodProps: PeriodPickerProps = {
    label: t(`${K}filter.period`),
    presets: PERIODS.map((p) => ({ value: p, label: t(`${K}filter.p.${p}`) })),
    value: period,
    range,
    onPreset: (v) => setPeriod(v),
    onRange: (r) => setPeriod(CUSTOM, r),
    max: todayOf(),
  };
  const add = {
    value: "new",
    label: t(`${K}new`),
    icon: <PlusIcon />,
    onSelect: () => navigate("/inventory/batches?pick=return"),
  };
  const filtered = !!query || !!supplierId;

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}description`)}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={add} />
        </PageHeader.Actions>
      </PageHeader.Root>
      <DataTable.Root<PurchaseReturn, Col>
        rows={listQ.data?.rows ?? []}
        columns={columns}
        rowKey={(r) => r.id}
        pageSize={PAGE_SIZE}
        onRowClick={(r) => navigate(`${LIST}/${r.id}`)}
        label={t(`${K}title`)}
        data-testid="return-list"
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
            groups={groups}
            count={chips.length + (period !== "all" ? 1 : 0)}
            onReset={() => {
              setParam("supplier", "", "");
              setPeriod("all");
            }}
          >
            <PeriodSheetSections {...periodProps} testId="sheet-return-period" />
          </PhoneFilters>
          <PeriodMenu {...periodProps} />
          <FilterMenu groups={groups} on={chips.length} />
        </DataTable.Toolbar>
        <FilterChips chips={chips} onClear={() => setParam("supplier", "", "")} />
        <QuickFilter
          label={t(`${K}col.status`)}
          value={quick}
          onValueChange={({ value }) => setParam("q", value, "action")}
          items={QUICKS.map((q) => ({
            value: q,
            label: t(`${K}quick.${q}`),
            count: counts[q],
            tone: q === "action" && (counts.action ?? 0) > 0 ? "action" : "plain",
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <Undo2Icon />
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
    </AppShell.Page>
  );
}
