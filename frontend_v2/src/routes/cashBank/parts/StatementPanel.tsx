import { chakra } from "@chakra-ui/react";
import { DataTable, DetailPage, EmptyState, notify, SanSkeleton } from "@wargasipil/san-ui-kit";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { QueryArea } from "../../../app/QueryArea";
import { useCanWrite } from "../access";
import { K, PAGE_SIZE, useLang } from "../format";
import type { MoneyTxn } from "../model";
import { type StatementColumn, statementColumnsOf, type StatementRow } from "../statementColumns";
import { type AccountData, useStatement } from "../queries";
import { type Month, monthWindow } from "../time";
import { describe, fullText } from "../words";
import { MonthMenu } from "./MonthMenu";
import { ReverseDialog } from "./ReverseDialog";
import { ServerPager } from "./ServerPager";
import type { TxnActions } from "./TxnMenu";

// StatementPanel is the Mutasi tab (kit guidelines, "Detail pages", rule 7):
// the month on the panel's heading, then the month's movements, newest
// first, each with the balance right after it. The server pages them
// (ListAccountEntries), so the table gets one page and the pager draws from
// the server's total. A row's "..." can cancel it (Batalkan transaksi, the
// owner only): the cancelled row stays, marked Dibatalkan, beside its
// Pembatalan row. Left out: the kit example's search box (no text search
// over movements) and the Semua / Masuk / Keluar switch (Keuangan filters by
// kind, not by money in or out).
export interface StatementPanelProps {
  data: AccountData;
  // The month list and the picked month are the page's, so the rail count
  // reads the same month as this list.
  months: readonly Month[];
  month: Month;
  onMonthChange(month: Month): void;
}

export function StatementPanel({ data, months, month, onMonthChange }: StatementPanelProps) {
  const account = data.account;
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const canWrite = useCanWrite();
  const [cancelling, setCancelling] = useState<{ open: boolean; txn: MoneyTxn | null; n: number }>({ open: false, txn: null, n: 0 });
  const [page, setPage] = useState(0);
  const span = monthWindow(month);
  const statementQ = useStatement(account.id, { from: span.from, to: span.to, page });

  const rows = useMemo<StatementRow[]>(
    () =>
      (statementQ.data?.rows ?? []).map((txn) => {
        const w = describe(txn, t);
        return { txn, ...w, text: fullText(w) };
      }),
    [statementQ.data, t],
  );

  const actions = useMemo<TxnActions>(
    () => ({
      openOther: (id) => navigate(`/cash-bank/${id}`),
      copy: (text) => {
        void navigator.clipboard?.writeText(text).catch(() => undefined);
        notify(t(`${K}txn.copied`), "success", text);
      },
      ...(canWrite ? { cancel: (txn: MoneyTxn) => setCancelling((c) => ({ open: true, txn, n: c.n + 1 })) } : {}),
    }),
    [navigate, t, canWrite],
  );
  const columns = useMemo(() => statementColumnsOf(t, lang, actions), [t, lang, actions]);

  const filters = (
    <chakra.div display="flex" gap="2" flexWrap="wrap" justifyContent="flex-end">
      <MonthMenu
        months={months}
        value={month}
        onChange={(m) => {
          onMonthChange(m);
          setPage(0);
        }}
      />
    </chakra.div>
  );

  return (
    <DetailPage.Panel value="statement" actions={filters}>
      <QueryArea query={statementQ} refreshing={statementQ.isPlaceholderData} skeleton={<SanSkeleton shape="line" lines={8} />}>
        {() => (
          <DataTable.Root<StatementRow, StatementColumn>
            rows={rows}
            columns={columns}
            rowKey={(r) => r.txn.id}
            pageSize={PAGE_SIZE}
            label={t(`${K}statement.label`, { name: account.name })}
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Title>{t(`${K}statement.empty`)}</EmptyState.Title>
                  <EmptyState.Description>{t(`${K}statement.emptyHint`)}</EmptyState.Description>
                </EmptyState.Root>
              }
            />
          </DataTable.Root>
        )}
      </QueryArea>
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
