import { Stack } from "@chakra-ui/react";
import { AppShell, DetailPage, SanSkeleton, StatusBadge, todayOf } from "@wargasipil/san-ui-kit";
import { type MouseEvent, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams, useSearchParams } from "react-router";

import { QueryArea } from "../../app/QueryArea";
import { useCanWrite } from "./access";
import { headerActions, tabsOf, warningsOf } from "./detail";
import { K, useLang } from "./format";
import { maskNumber, typeOf } from "./ledger";
import { OPENING_PARAM } from "./opening";
import { CountPanel } from "./parts/CountPanel";
import { OpeningDialog } from "./parts/OpeningDialog";
import { typeIcon } from "./parts/AccountIcon";
import { ReconcilePanel } from "./parts/ReconcilePanel";
import { RecapView } from "./parts/RecapView";
import { firstStatementFilter, type StatementFilter, StatementPanel } from "./parts/StatementPanel";
import { SummaryPanel } from "./parts/SummaryPanel";
import { type AccountData, useMoneyAccount, useStatement } from "./queries";
import { kindsOf, statementWindow } from "./statementFilter";
import { LIST, useAccountActions } from "./useAccountActions";
import { DOCUMENT_WIDTH } from "../../app/pageWidth";

// AccountDetailPage is one money account (/cash-bank/:id): the header (type
// icon, name and status, "type · number · holder", Pindahkan, Catat
// transaksi, "..."), the warning while a check is due, and the rail tabs:
// Ringkasan, then Uang with Mutasi, Rekap (per day or month over a range) and
// Cocokkan saldo (Hitung kas for a cash account). The tab is in the address
// (?tab=statement).
export default function AccountDetailPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const accountQ = useMoneyAccount(id);
  return (
    <AppShell.Page width={DOCUMENT_WIDTH} back={{ href: LIST, onClick: () => navigate(LIST) }}>
      <QueryArea
        query={accountQ}
        skeleton={
          <Stack gap="4">
            <SanSkeleton shape="line" w="40%" h="8" />
            <SanSkeleton shape="block" h="48" />
          </Stack>
        }
      >
        {(data) => <AccountView data={data} />}
      </QueryArea>
    </AppShell.Page>
  );
}

function AccountView({ data }: { data: AccountData }) {
  const { t } = useTranslation();
  const lang = useLang();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "summary";
  const setTab = (value: string) => setParams(value === "summary" ? {} : { tab: value }, { replace: true });
  const canWrite = useCanWrite();
  // Saldo awal: from the "..." menu, or opened by the bell's link
  // (?opening=1) for an account Justmart made at 0. A new key each time it
  // opens, so it starts from the opening in force.
  const [opening, setOpening] = useState({ open: params.has(OPENING_PARAM) && canWrite && data.account.active, n: 0 });
  useEffect(() => {
    if (!params.has(OPENING_PARAM)) return;
    const next = new URLSearchParams(params);
    next.delete(OPENING_PARAM);
    setParams(next, { replace: true });
  }, [params, setParams]);
  const { actions, dialogs, moveFrom, recordOn } = useAccountActions();
  const a = data.account;
  const type = typeOf(a.type);
  const Icon = typeIcon[type];
  // The Mutasi filter (period and kind) lives here so the rail count reads
  // the same movements as the list (the count's query is the list's first
  // page, shared in the cache).
  const [filter, setFilter] = useState<StatementFilter>(firstStatementFilter);
  const span = statementWindow(filter.period, todayOf());
  const kinds = useMemo(() => kindsOf(filter.kind), [filter.kind]);
  const statementCount = useStatement(a.id, { from: span.from, to: span.to, page: 0, kinds, actorId: filter.actor ?? "" }).data?.total;
  const tabs = useMemo(() => tabsOf(t, data, statementCount), [t, data, statementCount]);
  const warnings = useMemo(() => warningsOf(t, lang, data), [t, lang, data]);
  const subtitle = [t(`${K}type.${type}`), a.accountNumber ? maskNumber(a.accountNumber) : "", a.holder ? t(`${K}holder`, { holder: a.holder }) : ""]
    .filter(Boolean)
    .join(" · ");

  return (
    <>
      <DetailPage.Root tabs={tabs} value={tab} onValueChange={({ value }) => setTab(value)}>
        <DetailPage.Header
          back={{
            label: t(`${K}detail.back`),
            href: LIST,
            onClick: (e: MouseEvent<HTMLAnchorElement>) => {
              e.preventDefault();
              navigate(LIST);
            },
          }}
          media={<Icon />}
          title={a.name}
          status={
            <StatusBadge
              status={a.active ? "passed" : "skipped"}
              size="sm"
              label={a.active ? t(`${K}detail.active`) : t(`${K}detail.archived`)}
            />
          }
          subtitle={subtitle}
          actions={headerActions(t, a, {
            move: () => moveFrom(a.id),
            record: () => recordOn(a.id),
            edit: () => actions.edit(a),
            opening: () => setOpening((o) => ({ open: true, n: o.n + 1 })),
            archive: () => actions.archive(a),
            restore: () => actions.restore(a),
          }, canWrite)}
        />
        <DetailPage.Warnings items={warnings} />
        <DetailPage.Tabs>
          <SummaryPanel data={data} />
          <StatementPanel data={data} filter={filter} onFilterChange={setFilter} window={span} kinds={kinds} />
          <RecapView accountId={a.id} frame={(body) => <DetailPage.Panel value="recap">{body}</DetailPage.Panel>} />
          {type === "cash" ? <CountPanel account={a} /> : <ReconcilePanel account={a} />}
        </DetailPage.Tabs>
      </DetailPage.Root>
      {dialogs}
      <OpeningDialog
        key={`opening-${opening.n}`}
        open={opening.open}
        onOpenChange={({ open }) => setOpening((o) => ({ ...o, open }))}
        account={a}
        current={{ balance: data.openingBalance, at: data.openingAt }}
      />
    </>
  );
}
