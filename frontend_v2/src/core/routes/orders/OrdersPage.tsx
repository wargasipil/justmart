import { Box, Button, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, EmptyState, notify, PageHeader, QuickFilter, SearchInput, SummaryTiles, todayOf } from "@wargasipil/san-ui-kit";
import { ReceiptTextIcon, ShoppingCartIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import type { Sale } from "@gen/pos_iface/v1/sale_pb";

import { QueryArea } from "../../app/QueryArea";
import { useAuth } from "../../lib/auth";
import { saleClient, userClient } from "../../lib/clients";
import { hasRole, MANAGERS } from "../../lib/roles";
import { downloadCsv } from "../reports/csv";
import { useLang } from "../suppliers/format";
import { TableSkeleton } from "../suppliers/parts/Skeletons";
import { Pager } from "../transfers/parts/Pager";
import { type PeriodPickerProps, PeriodMenu } from "../../app/period/PeriodPicker";
import { CUSTOM, type DayRange, parseRange, setPeriodParams } from "../../lib/period";
import { useUrlParams } from "../../lib/useUrlParams";
import { canRefund, isPeriodSel, itemsText, PERIODS, type PeriodSel, QUICKS, type Quick, requestOfQuick, salesCsv } from "./model/orders";
import { CashierChip, CashierFilter, PhoneFilters, TableMenu } from "./parts/Filters";
import { columnsOf, customerText, type OrderColumn, payText, statusText } from "./parts/rows";
import { base, PAGE_SIZE, useCashiers, useChipCounts, useOrderList, useRefundWindow, useTiles, useUserNames } from "./queries";
import { useOrderActions } from "./useOrderActions";
import { K, money } from "./words";

const isQuick = (v: string | null): v is Quick => !!v && (QUICKS as readonly string[]).includes(v);

// OrdersPage is Pesanan (every role; a cashier sees their own sales, the
// server scopes it): the header with "Buka kasir", four tiles for the
// period's finished sales, then one white card: the server search, the
// period (today first), the cashier filter (managers), "..." with Export
// CSV, the status chips with counts, the sales newest first. A row opens
// the sale; its printer icon prints the receipt on this till's printer.
// The chip, period and cashier live in the URL (?q= &p= &cashier=; a range
// of one's own is ?p=custom&from=&to=). "Belum lunas" lists every sale still
// owed whatever the period; an empty list under a period offers "Lihat
// semua waktu", so older sales never hide behind zero chips.
export default function OrdersPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const { user } = useAuth();
  const manager = hasRole(user?.role, MANAGERS);
  const [params, setParams] = useUrlParams();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const quick: Quick = isQuick(params.get("q")) ? (params.get("q") as Quick) : "all";
  const period: PeriodSel = isPeriodSel(params.get("p")) ? (params.get("p") as PeriodSel) : "today";
  const range: DayRange | null = period === CUSTOM ? parseRange(params.get("from"), params.get("to")) : null;
  const cashierId = manager ? (params.get("cashier") ?? "") : "";
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const { actions, dialogs } = useOrderActions();
  const windowDays = useRefundWindow(manager).data;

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
    setParams((p) => setPeriodParams(p, "p", value, "today", r), { replace: true });
    setPage(0);
  };

  useEffect(() => {
    const h = setTimeout(() => {
      setQuery(search.trim());
      setPage(0);
    }, 250);
    return () => clearTimeout(h);
  }, [search]);

  const filter = { period, range, query, cashierId };
  const listQ = useOrderList(filter, quick, page);
  const tiles = useTiles(filter).data;
  const counts = useChipCounts(filter).data;
  const cashiersQ = useCashiers(manager);
  const cashiers = useMemo(() => (cashiersQ.data ?? []).map((u) => ({ id: u.id, name: u.name || u.email })), [cashiersQ.data]);
  const rows = listQ.data?.rows ?? [];
  const names = useUserNames(rows.map((r) => r.cashierUserId)).data;
  const gates = useMemo(() => ({ refundable: (s: Sale) => manager && canRefund(s, windowDays) }), [manager, windowDays]);
  const columns = useMemo(() => columnsOf({ t, lang, actions, gates, cashiers: names, phone }), [t, lang, actions, gates, names, phone]);

  const exportCsv = async () => {
    try {
      const res = await saleClient.listSales({ ...base(filter, quick), ...requestOfQuick(quick), limit: 1000 });
      const ids = [...new Set(res.sales.map((s) => s.cashierUserId))];
      const who = ids.length ? await userClient.resolveUsers({ ids }) : { users: [] };
      const nameOf = new Map(who.users.map((u) => [u.id, u.name || u.email]));
      const text = salesCsv(
        res.sales.map((s) => ({
          saleNo: s.saleNo,
          at: s.completedAt || s.createdAt,
          cashier: nameOf.get(s.cashierUserId) ?? "",
          customer: customerText(t, s),
          items: itemsText(s.items),
          pay: payText(t, s),
          status: statusText(t, s),
          total: s.total,
          outstanding: s.outstanding,
        })),
        [t(`${K}csv.no`), t(`${K}csv.time`), t(`${K}cashier`), t(`${K}col.customer`), t(`${K}col.items`), t(`${K}col.pay`), t(`${K}col.status`), t(`${K}col.total`), t(`${K}owed`)],
      );
      downloadCsv(`pesanan-${period}-${quick}.csv`, text);
      notify(t(`${K}exported`, { n: res.sales.length }), "success");
    } catch (err) {
      notify.failed({ title: t(`${K}exportFailed`), error: err });
    }
  };

  const openPos = { value: "pos", label: t(`${K}openPos`), icon: <ShoppingCartIcon />, onSelect: () => navigate("/pos") };
  const filtered = !!query || !!cashierId || quick !== "all";
  const today = period === "today";
  const periodProps: PeriodPickerProps = {
    label: t(`${K}period`),
    presets: PERIODS.map((p) => ({ value: p, label: t(`${K}periods.${p}`) })),
    value: period,
    range,
    onPreset: (v) => setPeriod(v),
    onRange: (r) => setPeriod(CUSTOM, r),
    max: todayOf(),
  };
  // seeAll: the list is empty under a period that may hide older sales.
  const seeAll = period !== "all" && quick !== "unpaid" && rows.length === 0;
  const count = Number(tiles?.saleCount ?? 0n);
  const revenue = tiles?.revenue ?? 0n;

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}description`)}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={openPos} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <SummaryTiles.Root mb="4" hideBelow="md" data-testid="order-tiles">
        <SummaryTiles.Tile label={today ? t(`${K}tile.countToday`) : t(`${K}tile.count`)} value={String(count)} loading={!tiles} />
        <SummaryTiles.Tile label={today ? t(`${K}tile.revenueToday`) : t(`${K}tile.revenue`)} value={money(revenue, lang)} loading={!tiles} />
        <SummaryTiles.Tile label={t(`${K}tile.average`)} value={money(count ? Number(revenue) / count : 0, lang)} loading={!tiles} />
        <SummaryTiles.Tile label={t(`${K}tile.items`)} value={String(Number(tiles?.itemsSold ?? 0n))} loading={!tiles} />
      </SummaryTiles.Root>

      <DataTable.Root<Sale, OrderColumn>
        rows={rows}
        columns={columns}
        rowKey={(s) => s.id}
        pageSize={PAGE_SIZE}
        onRowClick={(s) => actions.open(s)}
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
          <PhoneFilters
            period={periodProps}
            periodOn={period !== "today"}
            onResetPeriod={() => setPeriod("today")}
            cashiers={cashiers}
            cashierId={cashierId}
            onCashier={(id) => setParam("cashier", id, "")}
            canFilterCashier={manager}
            onExport={() => void exportCsv()}
          />
          <PeriodMenu {...periodProps} />
          {manager && <CashierFilter cashiers={cashiers} cashierId={cashierId} onCashier={(id) => setParam("cashier", id, "")} />}
          <DataTable.Actions hideBelow="md">
            <TableMenu onExport={() => void exportCsv()} />
          </DataTable.Actions>
        </DataTable.Toolbar>
        <CashierChip cashiers={cashiers} cashierId={cashierId} onCashier={(id) => setParam("cashier", id, "")} />
        <QuickFilter
          label={t(`${K}quick`)}
          value={quick}
          onValueChange={({ value }) => setParam("q", value, "all")}
          items={QUICKS.map((q) => ({
            value: q,
            label: t(`${K}quicks.${q}`),
            count: counts?.[q],
            tone: q === "unpaid" && (counts?.unpaid ?? 0) > 0 ? "action" : "plain",
          }))}
        />
        <QueryArea query={listQ} refreshing={listQ.isPlaceholderData} skeleton={<TableSkeleton picture={false} />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <ReceiptTextIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{filtered ? t(`${K}noMatch`) : today ? t(`${K}emptyToday`) : t(`${K}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${K}emptyHint`)}</EmptyState.Description>
                  {(seeAll || !filtered) && (
                    <EmptyState.Actions>
                      {seeAll && (
                        <Button variant="outline" onClick={() => setPeriod("all")} data-testid="see-all-time">
                          {t(`${K}seeAll`)}
                        </Button>
                      )}
                      {!filtered && (
                        <Button colorPalette="brand" onClick={openPos.onSelect}>
                          <ShoppingCartIcon />
                          {openPos.label}
                        </Button>
                      )}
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
