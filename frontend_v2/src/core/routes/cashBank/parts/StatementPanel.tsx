import { Text } from "@chakra-ui/react";
import { DataTable, DetailPage, EmptyState, SanSkeleton, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { type PeriodPickerProps, PeriodMenu, PeriodSheetSections } from "../../../app/period/PeriodPicker";
import { QueryArea } from "../../../app/QueryArea";
import { CUSTOM, rangeText } from "../../../lib/period";
import { type Chip, ExportMenu, FilterChips, type FilterGroup, FilterMenu, PhoneFilters } from "../../stock/parts/Filters";
import { useCanWrite } from "../access";
import { K, PAGE_SIZE, useLang } from "../format";
import type { EntryKind, MoneyTxn } from "../model";
import { downloadCsv } from "../../../lib/csv";
import { type AccountData, statementAll, useAccountActors, useStatement } from "../queries";
import { statementCsv } from "../statementExport";
import { type StatementColumn, statementColumnsOf, type StatementRow } from "../statementColumns";
import {
  changeFilter,
  DEFAULT_PRESET,
  docLinkOf,
  emptyHintKey,
  firstPeriod,
  type KindChoice,
  kindChoices,
  type StatementPeriod,
  type StatementPreset,
  statementPresets,
} from "../statementFilter";
import { describe, fullText } from "../words";
import { ReverseDialog } from "./ReverseDialog";
import { ServerPager } from "./ServerPager";
import type { TxnActions } from "./TxnMenu";

// StatementPanel is the Mutasi tab (kit guidelines, "Detail pages", rule 7):
// the movements of a period, newest first, each with the balance right after
// it. The toolbar: the period (this month at first; last month, three
// months, this year, everything, or "Pilih tanggal…" for a range of days
// that may run over many months) and Filter with the kind (Jenis); a kind on
// shows as a removable chip. Phones fold both into one filter sheet. The
// server pages the rows (ListAccountEntries), so the table gets one page and
// the pager draws from the server's total. A row's document is a link (the
// sale, the restock order, the other account, the fixed asset, the tax) and
// its "..." opens it too; "..." can also cancel a hand-booked row (Batalkan
// transaksi, the owner only): the cancelled row stays, marked Dibatalkan,
// beside its Pembatalan row.

export interface StatementFilter {
  period: StatementPeriod;
  kind: KindChoice | null;
  // actor: the Oleh filter, a user id (null = everyone; card HS1).
  actor: string | null;
}

export const firstStatementFilter: StatementFilter = { period: firstPeriod, kind: null, actor: null };

export interface StatementPanelProps {
  data: AccountData;
  // The filter and the window it reads are the page's, so the rail count
  // reads the same movements as this list.
  filter: StatementFilter;
  onFilterChange(f: StatementFilter): void;
  window: { from: number; to: number };
  kinds: readonly EntryKind[];
}

export function StatementPanel({ data, filter, onFilterChange, window: win, kinds }: StatementPanelProps) {
  const account = data.account;
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const canWrite = useCanWrite();
  const [cancelling, setCancelling] = useState<{ open: boolean; txn: MoneyTxn | null; n: number }>({ open: false, txn: null, n: 0 });
  const [page, setPage] = useState(0);
  const statementQ = useStatement(account.id, { from: win.from, to: win.to, page, kinds, actorId: filter.actor ?? "" });
  const actorsQ = useAccountActors(account.id);

  const set = (part: Partial<StatementFilter>) => {
    const next = changeFilter(filter, part);
    onFilterChange(next.filter);
    setPage(next.page);
  };

  const rows = useMemo<StatementRow[]>(
    () =>
      (statementQ.data?.rows ?? []).map((txn) => {
        const w = describe(txn, t);
        return { txn, ...w, text: fullText(w), link: docLinkOf(txn) };
      }),
    [statementQ.data, t],
  );

  const actions = useMemo<TxnActions>(
    () => ({
      open: (href) => navigate(href),
      copy: (text) => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
        notify(t(`${K}txn.copied`), "success", text);
      },
      ...(canWrite ? { cancel: (txn: MoneyTxn) => setCancelling((c) => ({ open: true, txn, n: c.n + 1 })) } : {}),
    }),
    [navigate, t, canWrite],
  );
  const columns = useMemo(() => statementColumnsOf(t, lang, actions), [t, lang, actions]);

  const kindName = (k: KindChoice) => t(`${K}kindFilter.${k}`);
  const kindGroup: FilterGroup = {
    name: t(`${K}statement.kind`),
    value: filter.kind ?? "",
    options: kindChoices.map((k) => ({ value: k, label: kindName(k) })),
    onChange: (v) => set({ kind: (v as KindChoice | null) || null }),
  };
  // Oleh: everyone who moved money on this account (card HS1).
  const actors = actorsQ.data ?? [];
  const actorName = (id: string) => actors.find((a) => a.userId === id)?.name ?? "—";
  const whoGroup: FilterGroup = {
    name: t(`${K}statement.who`),
    value: filter.actor ?? "",
    options: actors.map((a) => ({ value: a.userId, label: a.name })),
    onChange: (v) => set({ actor: v || null }),
  };
  const groups = actors.length > 0 || filter.actor ? [kindGroup, whoGroup] : [kindGroup];
  const periodProps: PeriodPickerProps = {
    label: t(`${K}statement.period`),
    presets: statementPresets.map((p) => ({ value: p, label: t(`${K}period.${p}`) })),
    value: filter.period.preset,
    range: filter.period.range,
    onPreset: (v) => set({ period: { preset: v as StatementPreset, range: null } }),
    onRange: (r) => set({ period: { preset: CUSTOM, range: r } }),
    max: todayOf(),
    testId: "statement-period",
  };
  const chips: Chip[] = [
    ...(filter.kind ? [{ key: "kind", label: t(`${K}statement.chipKind`, { value: kindName(filter.kind) }), onRemove: () => set({ kind: null }) }] : []),
    ...(filter.actor ? [{ key: "who", label: t(`${K}statement.chipWho`, { value: actorName(filter.actor) }), onRemove: () => set({ actor: null }) }] : []),
  ];
  // Unduh: every movement of this filter, with Oleh (card HS1).
  const exportCsv = async () => {
    try {
      const all = await statementAll(account.id, { from: win.from, to: win.to, kinds, actorId: filter.actor ?? "" });
      const file = `mutasi-${account.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.csv`;
      downloadCsv(file, statementCsv(all.rows, t, lang), [
        { key: "time", header: t(`${K}col.time`) },
        { key: "description", header: t(`${K}col.description`) },
        { key: "who", header: t(`${K}col.who`) },
        { key: "amount", header: t(`${K}col.amount`) },
        { key: "balance", header: t(`${K}col.balance`) },
      ]);
      notify(t(`${K}statement.exported`, { n: all.rows.length }), "success", file);
    } catch (err) {
      notify.failed({ title: t(`${K}statement.exportFailed`), error: err });
    }
  };
  const changed = (filter.period.preset === DEFAULT_PRESET ? 0 : 1) + chips.length;

  return (
    <DetailPage.Panel value="statement">
      <DataTable.Root<StatementRow, StatementColumn>
        rows={rows}
        columns={columns}
        rowKey={(r) => r.txn.id}
        pageSize={PAGE_SIZE}
        label={t(`${K}statement.label`, { name: account.name })}
        surface="plain"
        data-testid="statement-list"
      >
        <DataTable.Toolbar>
          <PhoneFilters groups={groups} count={changed} onReset={() => set(firstStatementFilter)}>
            <PeriodSheetSections {...periodProps} testId="statement-sheet-period" />
          </PhoneFilters>
          <PeriodMenu {...periodProps} />
          <FilterMenu groups={groups} on={chips.length} />
          <ExportMenu onExport={() => void exportCsv()} label={t(`${K}recap.more`)} exportLabel={t(`${K}statement.export`)} />
        </DataTable.Toolbar>
        <FilterChips chips={chips} onClear={() => set({ kind: null, actor: null })} />
        {filter.period.preset === CUSTOM && filter.period.range && (
          <Text textStyle="xs" color="ink.muted" mb="2" hideFrom="md" data-testid="statement-range">
            {rangeText(filter.period.range, lang)}
          </Text>
        )}
        <QueryArea query={statementQ} refreshing={statementQ.isPlaceholderData} skeleton={<SanSkeleton shape="line" lines={8} />}>
          {() => (
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Title>{t(`${K}statement.empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${K}${emptyHintKey(filter.period, filter.kind)}`)}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          )}
        </QueryArea>
      </DataTable.Root>
      <ServerPager page={page + 1} pageSize={PAGE_SIZE} total={statementQ.data?.total ?? 0} onPageChange={(p) => setPage(p - 1)} />
      <ReverseDialog
        key={`reverse-${cancelling.n}`}
        open={cancelling.open}
        onOpenChange={({ open }) => setCancelling((c) => ({ ...c, open }))}
        txn={cancelling.txn}
      />
    </DetailPage.Panel>
  );
}
