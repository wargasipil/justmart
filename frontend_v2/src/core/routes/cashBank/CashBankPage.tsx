import { Button, Stack, useBreakpointValue } from "@chakra-ui/react";
import { AppShell, DataTable, type DataTableGroups, EmptyState, icons, PageHeader, SanSkeleton } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, ArrowLeftRightIcon, CalendarRangeIcon, ListIcon, ReceiptIcon, TagsIcon, WalletIcon } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";

import { QueryArea } from "../../app/QueryArea";
import { useCanWrite } from "./access";
import { type AccountColumn, type AccountRow, columnsOf } from "./columns";
import { K, useLang } from "./format";
import { accountTypes, typeOf } from "./ledger";
import { TotalsBar } from "./parts/TotalsBar";
import { useMoneyAccounts, useMoneySummary } from "./queries";
import { CATEGORIES, RECAP, useAccountActions } from "./useAccountActions";
import { lastLine, subLine } from "./words";

// CashBankPage is "Kas & bank" (/cash-bank, OWNER + PHARMACIST): the header
// with Pindahkan uang (outline), Tambah akun (the solid main action) and a
// "..." (Rekap per hari, Akun untuk penjualan, Kategori transaksi, Lihat
// arsip); the totals;
// then the open table of accounts under a heading per type (DataTable's
// groups). A row opens the account. On phones: cards per type, Tambah in the
// top bar and the rest in its "...". `?archived=1` shows the archived
// accounts instead (no totals, Pulihkan in each row's "..."). Admin reads
// the same page without the write buttons.
export default function CashBankPage() {
  const { t } = useTranslation();
  const lang = useLang();
  const phone = useBreakpointValue({ base: true, md: false }, { ssr: false }) ?? false;
  const [params, setParams] = useSearchParams();
  const archived = params.get("archived") === "1";
  const accountsQ = useMoneyAccounts(archived, true, true);
  const summaryQ = useMoneySummary(!archived);
  const { actions, dialogs, add, moveFrom, salesAccounts } = useAccountActions();
  const canWrite = useCanWrite();
  const navigate = useNavigate();

  const rows = useMemo<AccountRow[]>(
    () => (accountsQ.data ?? []).map((a) => ({ a, sub: subLine(a, t), last: lastLine(a, t) })),
    [accountsQ.data, t],
  );
  const columns = useMemo(() => columnsOf({ t, lang, actions, phone, canWrite }), [t, lang, actions, phone, canWrite]);
  const groups = useMemo<DataTableGroups<AccountRow>>(
    () => ({ of: (r) => typeOf(r.a.type), order: accountTypes, label: (type) => t(`${K}group.${type}`) }),
    [t],
  );

  const showArchive = (on: boolean) => setParams(on ? { archived: "1" } : {}, { replace: false });
  const addAction = { value: "add", label: t(`${K}addAccount`), icon: <icons.add />, onSelect: add };
  const move = { value: "move", label: t(`${K}move`), icon: <ArrowLeftRightIcon />, onSelect: () => moveFrom() };
  const sales = { value: "sales", label: t(`${K}salesAccounts`), icon: <ReceiptIcon />, onSelect: salesAccounts };
  const categories = { value: "categories", label: t(`${K}categoriesMenu`), icon: <TagsIcon />, onSelect: () => navigate(CATEGORIES) };
  const recap = { value: "recap", label: t(`${K}recapMenu`), icon: <CalendarRangeIcon />, onSelect: () => navigate(RECAP) };
  const view = archived
    ? { value: "active", label: t(`${K}showActive`), icon: <ListIcon />, onSelect: () => showArchive(false) }
    : { value: "archive", label: t(`${K}showArchive`), icon: <ArchiveIcon />, onSelect: () => showArchive(true) };
  // Admin reads: no add, move or sales accounts.
  const more = canWrite ? [recap, sales, categories, view] : [recap, categories, view];

  return (
    <AppShell.Page>
      <PageHeader.Root>
        <PageHeader.Title>{archived ? t(`${K}archiveView.title`) : t(`${K}title`)}</PageHeader.Title>
        <PageHeader.Description>{archived ? t(`${K}archiveView.description`) : t(`${K}description`)}</PageHeader.Description>
        <PageHeader.Actions>
          {phone ? (
            <AppShell.PageActions main={canWrite ? addAction : undefined} more={canWrite && !archived ? [move, ...more] : more} phoneOnly />
          ) : (
            <>
              {canWrite && !archived && (
                <Button size="sm" variant="outline" onClick={() => moveFrom()}>
                  <ArrowLeftRightIcon />
                  {t(`${K}move`)}
                </Button>
              )}
              <AppShell.PageActions main={canWrite ? addAction : undefined} more={more} />
            </>
          )}
        </PageHeader.Actions>
      </PageHeader.Root>

      {!archived && (
        <QueryArea query={summaryQ} skeleton={<SanSkeleton shape="block" h="24" mb="5" />}>
          {(summary) => <TotalsBar summary={summary} />}
        </QueryArea>
      )}

      <QueryArea
        query={accountsQ}
        skeleton={
          <Stack gap="2">
            <SanSkeleton shape="line" lines={6} />
          </Stack>
        }
      >
        {() => (
          <DataTable.Root<AccountRow, AccountColumn>
            rows={rows}
            columns={columns}
            rowKey={(r) => r.a.id}
            groups={groups}
            onRowClick={(r) => actions.open(r.a)}
            label={t(`${K}tableLabel`)}
          >
            <DataTable.Table
              empty={
                <EmptyState.Root size="md">
                  <EmptyState.Indicator>
                    <WalletIcon />
                  </EmptyState.Indicator>
                  <EmptyState.Title>{archived ? t(`${K}archiveView.empty`) : t(`${K}empty`)}</EmptyState.Title>
                  <EmptyState.Description>{archived ? t(`${K}archiveView.emptyHint`) : t(`${K}emptyHint`)}</EmptyState.Description>
                  {!archived && canWrite && (
                    <EmptyState.Actions>
                      <Button colorPalette="brand" onClick={add}>
                        <icons.add />
                        {t(`${K}addAccount`)}
                      </Button>
                    </EmptyState.Actions>
                  )}
                </EmptyState.Root>
              }
            />
          </DataTable.Root>
        )}
      </QueryArea>
      {dialogs}
    </AppShell.Page>
  );
}
