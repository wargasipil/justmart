import { Text } from "@chakra-ui/react";
import { DataTable, DetailPage, EmptyState, SanSkeleton, todayOf } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { type PeriodPickerProps, PeriodMenu, PeriodSheetSections } from "../../../app/period/PeriodPicker";
import { QueryArea } from "../../../app/QueryArea";
import { CUSTOM, rangeText } from "../../../lib/period";
import { type Chip, FilterChips, type FilterGroup, FilterMenu, PhoneFilters } from "../../stock/parts/Filters";
import { useCanWrite } from "../access";
import { K, PAGE_SIZE, useLang } from "../format";
import type { EntryKind, MoneyTxn } from "../model";
import { type AccountData, useStatement } from "../queries";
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
}

export const firstStatementFilter: StatementFilter = { period: firstPeriod, kind: null };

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
  const statementQ = useStatement(account.id, { from: win.from, to: win.to, page, kinds });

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
  const chips: Chip[] = filter.kind
    ? [{ key: "kind", label: t(`${K}statement.chipKind`, { value: kindName(filter.kind) }), onRemove: () => set({ kind: null }) }]
    : [];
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
          <PhoneFilters groups={[kindGroup]} count={changed} onReset={() => set(firstStatementFilter)}>
            <PeriodSheetSections {...periodProps} testId="statement-sheet-period" />
          </PhoneFilters>
          <PeriodMenu {...periodProps} />
          <FilterMenu groups={[kindGroup]} on={chips.length} />
        </DataTable.Toolbar>
        <FilterChips chips={chips} onClear={() => set({ kind: null })} />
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
