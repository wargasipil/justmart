import { chakra, Heading, Stack } from "@chakra-ui/react";
import { type Column, DataTable, EmptyState, type Lang, SanSkeleton, StatusBadge } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import type { Reconciliation } from "@gen/finance_iface/v1/finance_pb";

import { QueryArea } from "../../../app/QueryArea";
import { K, plain, useLang } from "../format";
import { RECON_PAGE, useReconciliations } from "../queries";
import { countLine, countOf } from "../reconcile";
import { whenText } from "../statementColumns";
import { DifferenceValue } from "./DifferenceValue";
import { ServerPager } from "./ServerPager";

type HistoryColumn = "when" | "figures" | "difference" | "status";

// statusOf: how the difference was handled (nothing to handle when it matched).
function statusCell(r: Reconciliation, t: TFunction) {
  if (r.difference === 0n) return null;
  return r.booked ? (
    <StatusBadge status="warning" size="sm" label={t(`${K}rec.historyBooked`)} />
  ) : (
    <StatusBadge status="info" size="sm" label={t(`${K}rec.historyRecorded`)} />
  );
}

function columnsOf(t: TFunction, lang: Lang, cash: boolean): Column<Reconciliation, HistoryColumn>[] {
  return [
    {
      key: "when",
      header: t(cash ? `${K}rec.historyCounted` : `${K}rec.historyDate`),
      cell: (r) => (
        <chakra.span fontFamily="mono" textStyle="xs" whiteSpace="nowrap">
          {whenText(r.statementAt, lang)}
        </chakra.span>
      ),
      sortable: false,
      card: "meta",
      width: "8.5rem",
    },
    {
      key: "figures",
      header: t(`${K}rec.historyFiguresHead`),
      cell: (r) => {
        const count = r.cashCount.map((l) => ({ denomination: Number(l.denomination), count: Number(l.count) }));
        const parts = countOf(count);
        const line = count.length ? countLine(parts.counts, parts.coins, t(`${K}count.coins`)) : "";
        return (
          <Stack as="span" gap="0" minW="0">
            <chakra.span color="ink" fontVariantNumeric="tabular-nums">
              {t(cash ? `${K}rec.historyCountAmount` : `${K}rec.historyStatement`, { amount: plain(r.actualBalance, lang) })}
            </chakra.span>
            <chakra.span textStyle="xs" color="ink.muted" fontVariantNumeric="tabular-nums">
              {t(`${K}rec.historyApp`, { amount: plain(r.bookBalance, lang) })}
            </chakra.span>
            {(r.note || line) && (
              <chakra.span textStyle="xs" color="ink.muted">
                {[r.note, line].filter(Boolean).join(" · ")}
              </chakra.span>
            )}
          </Stack>
        );
      },
      sortable: false,
      card: "title",
    },
    {
      key: "difference",
      header: t(`${K}rec.difference`),
      cell: (r) => (
        <chakra.span fontWeight="semibold" textStyle="sm">
          <DifferenceValue value={Number(r.difference)} />
        </chakra.span>
      ),
      numeric: true,
      sortable: false,
      card: "badge",
    },
    { key: "status", header: "", cell: (r) => statusCell(r, t), sortable: false, card: "badge", width: "9rem" },
  ];
}

// ReconHistory lists an account's earlier checks under its check tab, newest
// first (ListReconciliations, paged by the server): when, what the statement
// (or the count, with its notes) said against the app, the difference, and
// whether it was written into the statement or only noted. Who did it is
// left out: the server sends only the user's id.
export function ReconHistory({ accountId, cash }: { accountId: string; cash: boolean }) {
  const { t } = useTranslation();
  const lang = useLang();
  const [page, setPage] = useState(0);
  const q = useReconciliations(accountId, page);
  const columns = useMemo(() => columnsOf(t, lang, cash), [t, lang, cash]);
  return (
    <chakra.section mt="8" aria-label={t(cash ? `${K}rec.historyCount` : `${K}rec.history`)}>
      <Heading as="h3" textStyle="sm" fontWeight="semibold" color="ink" mb="2">
        {t(cash ? `${K}rec.historyCount` : `${K}rec.history`)}
      </Heading>
      <QueryArea query={q} refreshing={q.isPlaceholderData} skeleton={<SanSkeleton shape="line" lines={3} />}>
        {(data) => (
          <DataTable.Root<Reconciliation, HistoryColumn>
            rows={data.rows}
            columns={columns}
            rowKey={(r) => r.id}
            pageSize={RECON_PAGE}
            label={t(cash ? `${K}rec.historyCount` : `${K}rec.history`)}
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="sm">
                  <EmptyState.Title>{t(cash ? `${K}rec.historyEmptyCount` : `${K}rec.historyEmpty`)}</EmptyState.Title>
                </EmptyState.Root>
              }
            />
          </DataTable.Root>
        )}
      </QueryArea>
      <ServerPager page={page + 1} pageSize={RECON_PAGE} total={q.data?.total ?? 0} onPageChange={(p) => setPage(p - 1)} />
    </chakra.section>
  );
}
