import { Button, chakra, HStack, IconButton, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, type Column, DataTable, EmptyState, fromIsoDate, isoDate, PageHeader, SanSkeleton, StatusBadge, SummaryTiles } from "@wargasipil/san-ui-kit";
import { ChevronLeftIcon, ChevronRightIcon, PercentIcon, SettingsIcon, WalletIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";

import type { StatementSettings, TaxPeriod } from "@gen/finance_iface/v1/statement_pb";

import { QueryArea } from "../../app/QueryArea";
import { useCanWrite } from "../cashBank/access";
import { money, unixDayText, useLang } from "../cashBank/format";
import { todayYmd } from "../cashBank/time";
import { dayMonth, type StatusTone, statusWords, taxStatus } from "./model";
import { monthName, PayTaxDialog } from "./parts/PayTaxDialog";
import { TaxSettingsDialog } from "./parts/TaxSettingsDialog";
import { useTaxPeriods } from "./queries";

const K = "v2.tax.";

type TaxColumn = "period" | "turnover" | "tax" | "paid" | "outstanding" | "status" | "actions";

const BADGE: Record<StatusTone, "passed" | "pending" | "warning" | "failed"> = {
  success: "passed",
  neutral: "pending",
  warning: "warning",
  danger: "failed",
};

const amount = (v: bigint, lang: "id" | "en") => (
  <chakra.span whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
    {money(v, lang)}
  </chakra.span>
);

// TaxPage is "Pajak" (/reports/tax, OWNER + PHARMACIST): PPh Final UMKM (PP
// 55/2022) per tax month of a year (the year stepper; January to this month).
// Tiles: the year's tax, paid and still owed. One row per month: its
// turnover, the tax, what was paid (each payment with its NTPN), what is
// left and the status (Lunas / Belum jatuh tempo, bayar paling lambat 15
// Jan / Lewat tempo). The owner pays a month ("Bayar") and opens "Pengaturan
// pajak"; Admin reads. With the tax off the page explains it instead.
export default function TaxPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const canWrite = useCanWrite();
  const thisYear = new Date().getFullYear();
  const [params, setParams] = useSearchParams();
  const year = Math.min(thisYear, Number(params.get("year")) || thisYear);
  const query = useTaxPeriods(year);
  const [paying, setPaying] = useState<{ period: TaxPeriod; n: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState({ open: false, n: 0 });
  const today = isoDate(todayYmd());

  const setYear = (y: number) => setParams(y === thisYear ? {} : { year: String(y) }, { replace: true });
  const openSettings = () => setSettingsOpen((s) => ({ open: true, n: s.n + 1 }));
  const pay = (p: TaxPeriod) => setPaying((s) => ({ period: p, n: (s?.n ?? 0) + 1 }));

  const columns = useMemo<Column<TaxPeriod, TaxColumn>[]>(() => {
    const status = (p: TaxPeriod) => {
      const w = statusWords(taxStatus(p, today), t, lang);
      return <StatusBadge status={BADGE[w.tone]} label={w.label} />;
    };
    const periodCell = (p: TaxPeriod) => {
      const report = fromIsoDate(p.reportDue);
      return (
        <Stack gap="0">
          <chakra.span fontWeight="medium">{monthName(p.period, lang)}</chakra.span>
          {p.tax > 0n && report && (
            <chakra.span textStyle="xs" color="ink.muted">
              {t(`${K}reportBy`, { date: dayMonth(report, lang) })}
            </chakra.span>
          )}
        </Stack>
      );
    };
    const paidCell = (p: TaxPeriod) => (
      <Stack gap="0" display={phone ? "inline-flex" : "flex"} align={phone ? "flex-start" : "flex-end"}>
        {amount(p.paid, lang)}
        {p.payments.map((x) => (
          <chakra.span key={x.id} textStyle="xs" color="ink.muted" whiteSpace="nowrap">
            {t(`${K}payment`, { amount: money(x.amount, lang), date: unixDayText(x.paidAt, lang) })}
            {x.ntpn ? ` · ${t(`${K}ntpn`, { ntpn: x.ntpn })}` : ""}
          </chakra.span>
        ))}
      </Stack>
    );
    const turnoverCell = (p: TaxPeriod) => (
      <Stack gap="0" display={phone ? "inline-flex" : "flex"} align={phone ? "flex-start" : "flex-end"}>
        {amount(p.turnover, lang)}
        {p.taxableTurnover !== p.turnover && (
          <chakra.span textStyle="xs" color="ink.muted" whiteSpace="nowrap">
            {t(`${K}taxable`, { amount: money(p.taxableTurnover, lang) })}
          </chakra.span>
        )}
      </Stack>
    );
    const action = (p: TaxPeriod) =>
      canWrite && p.outstanding > 0n ? (
        <Button
          size="xs"
          variant="outline"
          aria-label={t(`${K}payLabel`, { period: monthName(p.period, lang) })}
          onClick={(e) => {
            e.stopPropagation();
            pay(p);
          }}
        >
          <WalletIcon />
          {t(`${K}pay`)}
        </Button>
      ) : null;
    const cols: Column<TaxPeriod, TaxColumn>[] = [
      { key: "period", header: t(`${K}col.period`), cell: periodCell, card: "title" },
      { key: "turnover", header: t(`${K}col.turnover`), cell: turnoverCell, numeric: true, card: "meta" },
      { key: "tax", header: t(`${K}col.tax`), cell: (p) => amount(p.tax, lang), numeric: true, card: "meta" },
      { key: "paid", header: t(`${K}col.paid`), cell: paidCell, numeric: true, card: "meta" },
      { key: "outstanding", header: t(`${K}col.outstanding`), cell: (p) => <chakra.strong>{amount(p.outstanding, lang)}</chakra.strong>, numeric: true, card: "meta" },
      { key: "status", header: t(`${K}col.status`), cell: status, card: "badge" },
    ];
    if (canWrite) cols.push({ key: "actions", header: "", cell: action, width: "6rem", card: "badge" });
    // One year of months, oldest first, as the server lists them.
    return cols.map((c) => ({ ...c, sortable: false }));
  }, [t, lang, phone, canWrite, today]);

  const settingsAction = canWrite ? { value: "settings", label: t(`${K}settings`), icon: <SettingsIcon />, onSelect: openSettings } : undefined;

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{t(`${K}description`)}</PageHeader.Description>
        <PageHeader.Actions>
          <AppShell.PageActions main={settingsAction} />
        </PageHeader.Actions>
      </PageHeader.Root>

      <HStack gap="1" mb="4" aria-label={t(`${K}year`)}>
        <IconButton size="sm" variant="outline" aria-label={t(`${K}prevYear`)} onClick={() => setYear(year - 1)} disabled={year <= 2000}>
          <ChevronLeftIcon />
        </IconButton>
        <Text minW="16" textAlign="center" fontWeight="semibold" fontVariantNumeric="tabular-nums" data-testid="tax-year">
          {year}
        </Text>
        <IconButton size="sm" variant="outline" aria-label={t(`${K}nextYear`)} onClick={() => setYear(year + 1)} disabled={year >= thisYear}>
          <ChevronRightIcon />
        </IconButton>
      </HStack>

      <QueryArea query={query} refreshing={query.isPlaceholderData} skeleton={<TaxSkeleton />}>
        {(data) =>
          !data.settings?.pphFinalEnabled ? (
            <TaxOff canWrite={canWrite} onSettings={openSettings} />
          ) : (
            <>
              <SummaryTiles.Root mb="5" aria-label={t(`${K}tile.label`)}>
                <SummaryTiles.Tile label={t(`${K}tile.tax`)} value={money(data.totalTax, lang)} context={t(`${K}tile.taxContext`, { year })} />
                <SummaryTiles.Tile label={t(`${K}tile.paid`)} value={money(data.totalPaid, lang)} context={t(`${K}tile.paidContext`)} tone="good" />
                <SummaryTiles.Tile
                  label={t(`${K}tile.outstanding`)}
                  value={money(data.totalOutstanding, lang)}
                  context={t(`${K}tile.outstandingContext`)}
                  tone={data.totalOutstanding > 0n ? "warning" : "neutral"}
                />
              </SummaryTiles.Root>
              <DataTable.Root<TaxPeriod, TaxColumn> rows={data.periods} columns={columns} rowKey={(p) => p.period} label={t(`${K}tableLabel`)}>
                <DataTable.Table
                  empty={
                    <EmptyState.Root size="md">
                      <EmptyState.Indicator>
                        <PercentIcon />
                      </EmptyState.Indicator>
                      <EmptyState.Title>{t(`${K}empty`)}</EmptyState.Title>
                    </EmptyState.Root>
                  }
                />
              </DataTable.Root>
            </>
          )
        }
      </QueryArea>

      {paying && (
        <PayTaxDialog key={`pay-${paying.n}`} open onOpenChange={({ open }) => !open && setPaying(null)} period={paying.period} />
      )}
      {query.data?.settings && (
        <TaxSettingsDialog
          key={`settings-${settingsOpen.n}`}
          open={settingsOpen.open}
          onOpenChange={({ open }) => setSettingsOpen((s) => ({ ...s, open }))}
          settings={query.data.settings as StatementSettings}
        />
      )}
    </AppShell.Page>
  );
}

// TaxOff explains PPh Final UMKM while it is off; the owner gets the
// settings button.
function TaxOff({ canWrite, onSettings }: { canWrite: boolean; onSettings(): void }) {
  const { t } = useTranslation();
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>
        <PercentIcon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t(`${K}off.title`)}</EmptyState.Title>
      <EmptyState.Description>
        {t(`${K}off.text`)} {!canWrite && t(`${K}off.admin`)}
      </EmptyState.Description>
      {canWrite && (
        <EmptyState.Actions>
          <Button colorPalette="brand" onClick={onSettings}>
            <SettingsIcon />
            {t(`${K}off.enable`)}
          </Button>
        </EmptyState.Actions>
      )}
    </EmptyState.Root>
  );
}

function TaxSkeleton() {
  return (
    <Stack gap="4">
      <SanSkeleton shape="block" h="24" />
      <SanSkeleton shape="line" lines={8} />
    </Stack>
  );
}
