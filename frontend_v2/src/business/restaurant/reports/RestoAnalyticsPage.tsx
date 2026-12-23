import { Box, Button, Stack, Text } from "@chakra-ui/react";
import { AppShell, BarChart, DataTable, PageHeader, QuickFilter, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../core/lib/notify";
import { useQuery } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { RestoReportRow } from "@gen/pos_iface/v1/resto_report_pb";

import { PeriodMenu } from "../../../core/app/period/PeriodPicker";
import { activeWarehouseId } from "../../../core/lib/warehouse";
import { CUSTOM, type DayRange, localWindow, parseRange, setPeriodParams } from "../../../core/lib/period";
import { useUrlParams } from "../../../core/lib/useUrlParams";
import { downloadCsv } from "../../../core/routes/reports/csv";
import { useLang } from "../../../core/routes/suppliers/format";
import { kitchenClient } from "../kitchen/queries";
import { A, dateTime, Empty, figureColumns, money, ShiftTable, VoidTable, where } from "./anaParts";
import { ANA_PERIODS, anaWindow, csvOf, isAnaPeriod, isTab, num, pct, type Tab, TABS, viewOf } from "./model";
import { useClosedShifts, useRestoReport } from "./queries";

// RestoAnalyticsPage is a restaurant's Analitik (card R10, mockup resto_ana_1):
// one table per question, chosen by the chips at the top: per menu (food cost
// against its category's target), per category, per hour (with its chart),
// per order type, per ojol channel (what each app really earns after its
// commission), per waiter, the closed shifts and the dishes taken off after
// the kitchen had them. The period (30 days first) and the tab live in the
// URL (?p= &tab=); "Ekspor" downloads the tab as CSV. Official statements
// (Laba rugi ...) stay under Laporan.
export default function RestoAnalyticsPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const [params, setParams] = useUrlParams();
  const tab: Tab = isTab(params.get("tab")) ? (params.get("tab") as Tab) : "menu";
  const pRaw = params.get("p");
  const period = pRaw === CUSTOM ? CUSTOM : isAnaPeriod(pRaw) ? pRaw : "30d";
  const range: DayRange | null = period === CUSTOM ? parseRange(params.get("from"), params.get("to")) : null;
  const w = useMemo(() => (range ? localWindow(range) : anaWindow(period === CUSTOM ? "30d" : period)), [period, range]);
  const view = viewOf(tab);
  const report = useRestoReport(view ?? 0, w, view !== null);
  const shifts = useClosedShifts(w, tab === "shift");
  const voids = useQuery({
    queryKey: ["restoReports", "voids", activeWarehouseId(), w],
    queryFn: () => kitchenClient.listVoidLog({ fromUnix: w.fromUnix, toUnix: w.toUnix, limit: 200 }),
    enabled: tab === "void",
  });

  const setTab = (v: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (v === "menu") next.delete("tab");
        else next.set("tab", v);
        return next;
      },
      { replace: true },
    );
  const setPeriod = (value: string, r?: DayRange | null) => setParams((p) => setPeriodParams(p, "p", value, "30d", r), { replace: true });

  const rows = report.data?.rows ?? [];
  const total = report.data?.total;
  const columns = useMemo(() => (view === null ? [] : figureColumns(tab, t, lang)), [tab, t, lang, view]);
  const voidLines = (voids.data?.tickets ?? []).flatMap((tk) => tk.lines.map((l) => ({ tk, l })));

  const exportCsv = () => {
    try {
      let text: string;
      if (tab === "shift") {
        text = csvOf(
          [t(`${A}col.drawer`), t(`${A}col.opened`), t(`${A}col.closed`), t(`${A}col.orders`), t(`${A}col.cashSales`), t(`${A}col.difference`)],
          (shifts.data ?? []).map((s) => [s.drawerName, s.openedByName, dateTime(s.closedAt, lang), s.saleCount, num(s.cashSales), num(s.difference)]),
        );
      } else if (tab === "void") {
        text = csvOf(
          [t(`${A}col.time`), t(`${A}col.dish`), t(`${A}col.qty`), t(`${A}col.where`), t(`${A}col.by`), t(`${A}col.reason`), t(`${A}col.value`)],
          voidLines.map(({ tk, l }) => [dateTime(tk.createdAt, lang), l.productName, l.qty, where(tk, t), tk.actorName, tk.reason, num(l.amount)]),
        );
      } else {
        text = csvOf(
          columns.map((c) => c.header),
          rows.map((r) => columns.map((c) => String(c.value?.(r) ?? ""))),
        );
      }
      downloadCsv(`analitik-${tab}.csv`, text);
      notify(t(`${A}exported`), "success");
    } catch (err) {
      notify.failed({ title: t(`${A}exportFailed`), error: err });
    }
  };

  const hourPoints = tab === "hour" ? rows.map((r) => ({ label: r.key, value: num(r.figures?.sales) })) : [];

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${A}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${A}description`)}</PageHeader.Description>
        <PageHeader.Actions>
          <PeriodMenu
            label={t(`${A}period`)}
            presets={ANA_PERIODS.map((p) => ({ value: p, label: t(`${A}periods.${p}`) }))}
            value={period}
            range={range}
            onPreset={(v) => setPeriod(v)}
            onRange={(r) => setPeriod(CUSTOM, r)}
            max={todayOf()}
            testId="ana-period"
          />
          <Button variant="outline" bg="surface" size="sm" onClick={exportCsv} hideBelow="md" data-testid="ana-export">
            <DownloadIcon />
            {t(`${A}export`)}
          </Button>
        </PageHeader.Actions>
      </PageHeader.Root>

      <Stack gap="4" bg="surface" borderWidth="1px" borderColor="border" rounded="lg" p={{ base: "3", md: "4" }}>
        {/* The period on a phone (the header's menu is desktop-only). */}
        <Box hideFrom="md">
          <QuickFilter
            label={t(`${A}period`)}
            value={period === CUSTOM ? "" : period}
            onValueChange={({ value }) => setPeriod(value)}
            items={ANA_PERIODS.map((p) => ({ value: p, label: t(`${A}periods.${p}`) }))}
            phone="chips"
            data-testid="ana-period-phone"
          />
        </Box>
        <QuickFilter
          label={t(`${A}tabs`)}
          value={tab}
          onValueChange={({ value }) => setTab(value)}
          items={TABS.map((v) => ({ value: v, label: t(`${A}tab.${v}`) }))}
          phone="chips"
          data-testid="ana-tabs"
        />

        {tab === "hour" && (
          <BarChart label={t(`${A}tab.hour`)} data={hourPoints} loading={report.isPending} height={160} format={(v) => money(v, lang)} data-testid="ana-hour-chart" />
        )}

        {view !== null && (
          <>
            <DataTable.Root<RestoReportRow, string>
              rows={rows}
              columns={columns}
              rowKey={(r) => r.key || "-"}
              pageSize={500}
              defaultSort={tab === "hour" ? undefined : { key: "sales", desc: true }}
              label={t(`${A}tab.${tab}`)}
              data-testid={`ana-table-${tab}`}
            >
              <DataTable.Table empty={<Empty loading={report.isPending} />} />
            </DataTable.Root>
            {total && rows.length > 0 && (
              <Text textStyle="sm" color="ink.muted" data-testid="ana-total">
                {t(`${A}total`, {
                  sales: money(total.sales, lang),
                  n: num(total.orders),
                  hpp: money(total.hpp, lang),
                  commission: money(total.commission, lang),
                  profit: money(total.grossProfit, lang),
                  fc: pct(total.foodCostBp),
                })}
              </Text>
            )}
            <Text textStyle="xs" color="ink.muted">
              {t(tab === "menu" || tab === "category" ? `${A}noteMenu` : `${A}note`)}
            </Text>
          </>
        )}

        {tab === "shift" && <ShiftTable shifts={shifts.data ?? []} loading={shifts.isPending} />}
        {tab === "void" && (
          <VoidTable lines={voidLines} loading={voids.isPending} totalAmount={num(voids.data?.totalAmount)} count={voids.data?.total ?? 0} />
        )}
      </Stack>
    </AppShell.Page>
  );
}
