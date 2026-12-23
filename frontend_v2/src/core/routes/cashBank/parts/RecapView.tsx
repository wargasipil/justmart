import { chakra, Stack, Text, useBreakpointValue } from "@chakra-ui/react";
import { DataTable, icons, SanSkeleton, SummaryTiles, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import type { Column } from "@wargasipil/san-ui-kit";
import { CalendarRangeIcon, WalletIcon } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { type PeriodPickerProps, PeriodMenu, PeriodSheetSections } from "../../../app/period/PeriodPicker";
import { QueryArea } from "../../../app/QueryArea";
import { downloadCsv } from "../../../lib/csv";
import { CUSTOM, rangeText } from "../../../lib/period";
import { ChoiceMenu, ExportMenu, type FilterGroup, PhoneFilters } from "../../stock/parts/Filters";
import { K, money, plain, signed, useLang } from "../format";
import { useMoneyAccounts, useRecap } from "../queries";
import {
  firstRecapPeriod,
  type Grain,
  grains,
  MAX_DAYS,
  MOVEMENTS,
  type Movement,
  moved,
  periodName,
  type RecapPeriod,
  type RecapPreset,
  recapCsv,
  recapPresets,
  recapTotals,
  recapWindow,
  type ReportRowLike,
  shownMovements,
} from "../recap";

// RecapView is Rekap (P7, the old Laporan keuangan): money in and out per day
// or per month over a range, for one account (its detail tab) or for every
// account with a pick of one (/cash-bank/recap). The toolbar: the period
// (this month at first, months, the year or a range of days, at most 366),
// Harian / Bulanan, the account (the whole-shop page), and "..." Ekspor CSV;
// phones fold them into one filter sheet. Then four tiles (opening, in, out,
// closing), the table (only the kinds that moved; a Total row at the end; a
// card per period on phones) and, on the whole-shop page, where each account
// closed.

interface RecapRow extends ReportRowLike {
  key: string;
  total?: boolean;
}

type RecapColumn = "period" | "opening" | Movement | "change" | "closing";

export interface RecapViewProps {
  // accountId fixes the account (its detail tab); unset = every account with
  // a pick of one.
  accountId?: string;
  // frame wraps the view (the detail panel or the page body).
  frame?(body: ReactNode): ReactNode;
}

const amount = (v: bigint, lang: "id" | "en", bold?: boolean) => (
  <chakra.span
    color={v === 0n ? "ink.muted" : v > 0n ? "green.fg" : "red.fg"}
    fontWeight={bold ? "semibold" : undefined}
    whiteSpace="nowrap"
    fontVariantNumeric="tabular-nums"
  >
    {v === 0n ? "—" : signed(v, lang)}
  </chakra.span>
);

const balance = (v: bigint, lang: "id" | "en", bold?: boolean) => (
  <chakra.span color={v < 0n ? "red.fg" : "ink"} fontWeight={bold ? "semibold" : undefined} whiteSpace="nowrap" fontVariantNumeric="tabular-nums">
    {plain(v, lang)}
  </chakra.span>
);

export function RecapView({ accountId: fixedAccount, frame = (b) => b }: RecapViewProps) {
  const { t } = useTranslation();
  const lang = useLang();
  const today = todayOf();
  const [period, setPeriod] = useState<RecapPeriod>(firstRecapPeriod);
  const [grain, setGrain] = useState<Grain>("day");
  const [picked, setPicked] = useState("");
  const accountId = fixedAccount ?? picked;
  const win = recapWindow(period, today);
  const recapQ = useRecap(accountId, win.from, win.to, grain === "month");
  const accountsQ = useMoneyAccounts(false, !fixedAccount);
  const archivedQ = useMoneyAccounts(true, !fixedAccount);
  const names = useMemo(
    () => new Map([...(accountsQ.data ?? []), ...(archivedQ.data ?? [])].map((a) => [a.id, a.name])),
    [accountsQ.data, archivedQ.data],
  );

  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const report = recapQ.data;
  const shown = useMemo(() => shownMovements(report?.rows ?? []), [report]);
  // A phone lists only the periods that moved (a month of quiet days would
  // be a long run of zero cards); the table shows every period.
  const quiet = phone ? (report?.rows ?? []).filter((r) => !moved(r)).length : 0;
  const rows = useMemo<RecapRow[]>(() => {
    const out: RecapRow[] = (report?.rows ?? []).filter((r) => !phone || moved(r)).map((r) => ({ ...r, key: r.period }));
    if (report?.total && (report.rows.length > 1 || phone)) out.push({ ...report.total, key: "total", total: true });
    return out;
  }, [report, phone]);
  const totals = recapTotals(report?.rows ?? [], report?.total);

  const columns = useMemo<Column<RecapRow, RecapColumn>[]>(
    () => [
      {
        key: "period",
        header: t(`${K}recap.col.${grain}`),
        cell: (r) => (
          <chakra.span fontWeight={r.total ? "semibold" : undefined} whiteSpace="nowrap">
            {r.total ? t(`${K}recap.total`) : periodName(r.period, lang)}
          </chakra.span>
        ),
        sortable: false,
        card: "title",
      },
      {
        key: "opening",
        header: t(`${K}recap.col.opening`),
        cell: (r) => balance(r.openingBalance, lang, r.total),
        numeric: true,
        sortable: false,
        card: "hidden",
      },
      ...shown.map(
        (m): Column<RecapRow, RecapColumn> => ({
          key: m,
          header: t(`${K}recap.col.${m}`),
          cell: (r) => amount(r[m], lang, r.total),
          numeric: true,
          sortable: false,
          card: "hidden",
        }),
      ),
      {
        key: "change",
        header: t(`${K}recap.col.change`),
        cell: (r) => amount(r.change, lang, true),
        numeric: true,
        sortable: false,
        card: "meta",
      },
      {
        key: "closing",
        header: t(`${K}recap.col.closing`),
        cell: (r) => balance(r.closingBalance, lang, true),
        numeric: true,
        sortable: false,
        card: "value",
      },
    ],
    [t, lang, grain, shown],
  );

  const exportCsv = () => {
    if (!report) return;
    const csvRows = recapCsv(report.rows, report.total, { total: t(`${K}recap.total`), period: (p) => periodName(p, lang) });
    const who = accountId ? (names.get(accountId) ?? "akun") : t(`${K}recap.allFile`);
    const file = `rekap-${who.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
    downloadCsv(file, csvRows, [
      { key: "period", header: t(`${K}recap.col.${grain}`), text: true },
      { key: "opening", header: t(`${K}recap.col.opening`) },
      ...MOVEMENTS.map((m) => ({ key: m, header: t(`${K}recap.col.${m}`) })),
      { key: "change", header: t(`${K}recap.col.change`) },
      { key: "closing", header: t(`${K}recap.col.closing`) },
    ]);
    notify(t(`${K}recap.exported`, { n: csvRows.length }), "success", file);
  };

  const periodProps: PeriodPickerProps = {
    label: t(`${K}recap.period`),
    presets: recapPresets.map((p) => ({ value: p, label: t(`${K}period.${p}`) })),
    value: period.preset,
    range: period.range,
    onPreset: (v) => setPeriod({ preset: v as RecapPreset, range: null }),
    onRange: (r) => setPeriod({ preset: CUSTOM, range: r }),
    max: today,
    testId: "recap-period",
  };
  const grainGroup: FilterGroup = {
    name: t(`${K}recap.grain`),
    value: grain,
    options: grains.map((g) => ({ value: g, label: t(`${K}recap.by.${g}`) })),
    onChange: (v) => v && setGrain(v as Grain),
    noAny: true,
  };
  const accountGroup: FilterGroup = {
    name: t(`${K}recap.account`),
    value: picked,
    options: [{ value: "", label: t(`${K}recap.allAccounts`) }, ...(accountsQ.data ?? []).map((a) => ({ value: a.id, label: a.name }))],
    onChange: (v) => setPicked(v ?? ""),
    noAny: true,
  };
  const groups = fixedAccount ? [grainGroup] : [grainGroup, accountGroup];
  const exportItem = { value: "export", label: t(`${K}recap.export`), icon: <icons.download aria-hidden />, onSelect: exportCsv };

  const body = (
    <Stack gap="4">
      <QueryArea query={recapQ} refreshing={recapQ.isPlaceholderData} skeleton={<SanSkeleton shape="block" h="24" />}>
        {() => (
          <SummaryTiles.Root data-testid="recap-tiles">
            <SummaryTiles.Tile label={t(`${K}recap.tile.opening`)} value={money(totals.opening, lang)} />
            <SummaryTiles.Tile label={t(`${K}recap.tile.in`)} value={money(totals.moneyIn, lang)} tone="good" />
            <SummaryTiles.Tile label={t(`${K}recap.tile.out`)} value={money(totals.moneyOut, lang)} tone="danger" />
            <SummaryTiles.Tile label={t(`${K}recap.tile.closing`)} value={money(totals.closing, lang)} />
          </SummaryTiles.Root>
        )}
      </QueryArea>
      <DataTable.Root<RecapRow, RecapColumn>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.key}
        pageSize={Math.max(rows.length, 1)}
        label={t(`${K}recap.label`)}
        size="sm"
        data-testid="recap-table"
      >
        <DataTable.Toolbar>
          <PhoneFilters
            groups={groups}
            count={(period.preset === firstRecapPeriod.preset ? 0 : 1) + (grain === "day" ? 0 : 1) + (picked ? 1 : 0)}
            onReset={() => {
              setPeriod(firstRecapPeriod);
              setGrain("day");
              setPicked("");
            }}
            actions={[exportItem]}
          >
            <PeriodSheetSections {...periodProps} testId="recap-sheet-period" />
          </PhoneFilters>
          <PeriodMenu {...periodProps} />
          <ChoiceMenu group={grainGroup} icon={<CalendarRangeIcon />} testId="recap-grain" />
          {!fixedAccount && <ChoiceMenu group={accountGroup} icon={<WalletIcon />} testId="recap-account" />}
          <DataTable.Actions hideBelow="md">
            <ExportMenu onExport={exportCsv} label={t(`${K}recap.more`)} exportLabel={t(`${K}recap.export`)} />
          </DataTable.Actions>
        </DataTable.Toolbar>
        {win.capped && (
          <Text textStyle="xs" color="ink.muted" mb="2" data-testid="recap-capped">
            {t(`${K}recap.capped`, { n: MAX_DAYS })}
          </Text>
        )}
        {period.preset === CUSTOM && period.range && (
          <Text textStyle="xs" color="ink.muted" mb="2" hideFrom="md">
            {rangeText(period.range, lang)}
          </Text>
        )}
        {quiet > 0 && (
          <Text textStyle="xs" color="ink.muted" mb="2" data-testid="recap-quiet">
            {t(`${K}recap.quiet.${grain}`, { n: quiet })}
          </Text>
        )}
        <QueryArea query={recapQ} refreshing={recapQ.isPlaceholderData} skeleton={<SanSkeleton shape="line" lines={8} />}>
          {() => <DataTable.Table />}
        </QueryArea>
      </DataTable.Root>
      {!fixedAccount && report && report.accounts.length > 0 && (
        <AccountClosings rows={report.accounts} names={names} />
      )}
    </Stack>
  );
  return <>{frame(body)}</>;
}

interface ClosingRow {
  accountId: string;
  openingBalance: bigint;
  change: bigint;
  closingBalance: bigint;
}

// AccountClosings: where each account stood at the start and the end of the
// range, a row per account (its name opens it).
function AccountClosings({ rows, names }: { rows: readonly ClosingRow[]; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation();
  const lang = useLang();
  const columns: Column<ClosingRow, "account" | "opening" | "change" | "closing">[] = [
    {
      key: "account",
      header: t(`${K}recap.col.account`),
      cell: (r) => (
        <chakra.span color="brand.fg" fontWeight="medium" textDecoration="underline" textUnderlineOffset="2px">
          <Link to={`/cash-bank/${r.accountId}`}>{names.get(r.accountId) ?? "—"}</Link>
        </chakra.span>
      ),
      sortable: false,
      card: "title",
    },
    { key: "opening", header: t(`${K}recap.col.opening`), cell: (r) => balance(r.openingBalance, lang), numeric: true, sortable: false, card: "hidden" },
    { key: "change", header: t(`${K}recap.col.change`), cell: (r) => amount(r.change, lang), numeric: true, sortable: false, card: "meta" },
    { key: "closing", header: t(`${K}recap.col.closing`), cell: (r) => balance(r.closingBalance, lang, true), numeric: true, sortable: false, card: "value" },
  ];
  return (
    <DataTable.Root<ClosingRow, "account" | "opening" | "change" | "closing">
      rows={rows}
      columns={columns}
      rowKey={(r) => r.accountId}
      pageSize={Math.max(rows.length, 1)}
      label={t(`${K}recap.perAccount`)}
      size="sm"
      data-testid="recap-accounts"
    >
      <Text fontWeight="semibold" mb="2">
        {t(`${K}recap.perAccount`)}
      </Text>
      <DataTable.Table />
    </DataTable.Root>
  );
}
