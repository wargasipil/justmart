import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import {
  AccountStatus,
  type AccountEntry,
  type CreateAccountRequestSchema,
  EntryKind,
  type ReconcileAccountRequestSchema,
  type RecordCapitalRequestSchema,
  type RecordExpenseRequestSchema,
  type RecordIncomeRequestSchema,
  type ReverseEntryRequestSchema,
  type SetOpeningBalanceRequestSchema,
  type SetWarehouseAccountsRequestSchema,
  type TransferFundsRequestSchema,
  type UpdateAccountRequestSchema,
  ReportGranularity,
  type WarehouseAccounts,
} from "@gen/finance_iface/v1/finance_pb";

import { financeClient } from "../../lib/clients";
import { fetchAll } from "../../lib/fetchAll";
import { PAGE_SIZE } from "./format";
import { openingOf } from "./opening";
import {
  accountOf,
  type CategoryKindName,
  categoryOf,
  type MoneyAccount,
  type MoneyCategory,
  type MoneyTxn,
  monthFlows,
  reconcileDue,
  totalsOf,
  txnOf,
  wireCategoryKind,
} from "./model";
import { statementPage } from "./statementFilter";
import { monthWindow, todayYmd, unixOfDate } from "./time";

// The Kas & bank screens' server state, read from accounting's Keuangan
// (FinanceService). Every key starts with "money", so any write (a transfer,
// a capital movement, a check, a supplier payment) refreshes the list, the
// totals, the account and its statement with one invalidation.

// A shop has a handful of money accounts, so the list asks for one big page
// and groups it by type on the client instead of paging (the old frontend's
// ALL_LIMIT; the server's page cap).
const ALL_LIMIT = 1000;
// The likely causes of a difference (useLedger) read the movements of the
// checked day and the day before, newest first, and keep at most the 3 newest
// that are not an opening or an adjustment (reconcile.ts likelyCauses). The
// 500 newest rows of those two days always hold those 3, however busy the
// till, so this one page is enough and is deliberately not paged.
const LEDGER_LIMIT = 500;

export interface StatementOpts {
  // [from, to) in unix seconds; 0 = an open end.
  from: number;
  to: number;
  page: number;
  // kinds: the Jenis filter's entry kinds (none = every kind).
  kinds?: readonly EntryKind[];
  // actorId: the Oleh filter ("" or absent = everyone).
  actorId?: string;
}

export const moneyKeys = {
  all: ["money"] as const,
  accounts: (archived: boolean, withLast: boolean) => ["money", "accounts", archived, withLast] as const,
  summary: ["money", "summary"] as const,
  account: (id: string) => ["money", "account", id] as const,
  statement: (id: string, o: StatementOpts) => ["money", "statement", id, o] as const,
  ledger: (id: string, from: number, to: number) => ["money", "ledger", id, from, to] as const,
  balanceAt: (id: string, at: number) => ["money", "balanceAt", id, at] as const,
  recons: (id: string, page: number) => ["money", "recons", id, page] as const,
  recap: (accountId: string, from: number, to: number, monthly: boolean) => ["money", "recap", accountId, from, to, monthly] as const,
  categories: (archived: boolean) => ["money", "categories", archived] as const,
  warehouseAccounts: ["money", "warehouseAccounts"] as const,
};

async function takingsAccounts(): Promise<WarehouseAccounts[]> {
  return (await financeClient.listWarehouseAccounts({ limit: ALL_LIMIT })).warehouses;
}

// useMoneyAccounts: the active accounts, or (archived) only the archived
// ones. withLast also asks each account for its newest movement (the list's
// "Terakhir" column: one small read per account; a shop has a handful).
export function useMoneyAccounts(archived = false, enabled = true, withLast = false) {
  return useQuery({
    queryKey: moneyKeys.accounts(archived, withLast),
    queryFn: async (): Promise<MoneyAccount[]> => {
      const [list, takings] = await Promise.all([
        financeClient.listAccounts({ includeArchived: archived, limit: ALL_LIMIT }),
        takingsAccounts(),
      ]);
      const rows = list.accounts.filter((a) => (a.status === AccountStatus.ARCHIVED) === archived);
      const newest = withLast
        ? await Promise.all(rows.map(async (a) => (await financeClient.listAccountEntries({ accountId: a.id, limit: 1 })).entries[0]))
        : [];
      return rows.map((a, i) => {
        const last = newest[i];
        const row = accountOf(a, takings, last?.occurredAt ?? 0n);
        if (last) {
          row.lastActivityKind = last.kind;
          row.lastActivityAmount = last.amount;
        }
        return row;
      });
    },
    enabled,
  });
}

export function useMoneySummary(enabled = true) {
  return useQuery({
    queryKey: moneyKeys.summary,
    queryFn: async () => totalsOf(await financeClient.getAccountsSummary({})),
    enabled,
  });
}

// AccountData is an account with what its detail page shows beside it.
export interface AccountData {
  account: MoneyAccount;
  // this month's money in and out (out as a positive number).
  monthIn: bigint;
  monthOut: bigint;
  // txnCount is every movement of the account.
  txnCount: number;
  // The opening balance in force and its moment (opening.ts openingOf: the
  // opening entries not undone by a correction; the creation time when
  // there is none).
  openingBalance: bigint;
  openingAt: bigint;
  // reconcileDue: a cash drawer not counted for 7 days, a bank or wallet not
  // reconciled for 30.
  reconcileDue: boolean;
}

export function useMoneyAccount(id: string) {
  return useQuery({
    queryKey: moneyKeys.account(id),
    queryFn: async (): Promise<AccountData> => {
      const month = monthWindow(todayYmd());
      const [res, takings, all, opening, thisMonth] = await Promise.all([
        financeClient.getAccount({ id }),
        takingsAccounts(),
        financeClient.listAccountEntries({ accountId: id, limit: 1 }),
        // Every opening row: a corrected opening (Saldo awal, SetOpeningBalance)
        // leaves the old one and its cancellation behind.
        financeClient.listAccountEntries({ accountId: id, kinds: [EntryKind.OPENING_BALANCE], limit: 200 }),
        // One row is enough: the month's in / out come as the server's sums
        // over every movement of the month (monthFlows), not from the rows.
        financeClient.listAccountEntries({ accountId: id, fromUnix: BigInt(month.from), toUnix: BigInt(month.to), limit: 1 }),
      ]);
      if (!res.account) throw new Error("account not found");
      const account = accountOf(res.account, takings, all.entries[0]?.occurredAt ?? 0n);
      const open = openingOf(opening.entries, account.createdAt);
      return {
        account,
        ...monthFlows(thisMonth),
        txnCount: all.total,
        openingBalance: open.balance,
        openingAt: open.at,
        reconcileDue: reconcileDue(account, opening.entries.length ? open.at : 0n, unixOfDate(new Date())),
      };
    },
    enabled: !!id,
  });
}

// statementRows names the other account of each transfer (ResolveAccounts).
async function statementRows(entries: readonly AccountEntry[]): Promise<MoneyTxn[]> {
  const ids = [...new Set(entries.map((e) => e.counterAccountId).filter(Boolean))];
  const refs = ids.length ? (await financeClient.resolveAccounts({ ids })).accounts : [];
  const names = new Map(refs.map((r) => [r.id, r.name]));
  return entries.map((e) => txnOf(e, names));
}

// useStatement: one server page of the movements of a period (and one kind),
// newest first, each with the balance right after it.
export function useStatement(accountId: string, o: StatementOpts) {
  return useQuery({
    queryKey: moneyKeys.statement(accountId, o),
    queryFn: async () => {
      const res = await financeClient.listAccountEntries({
        accountId,
        fromUnix: BigInt(o.from),
        toUnix: BigInt(o.to),
        kinds: [...(o.kinds ?? [])],
        actorId: o.actorId ?? "",
        ...statementPage(o.page, PAGE_SIZE),
      });
      return { rows: await statementRows(res.entries), total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!accountId,
  });
}

// statementAll: every movement of the filter (all pages), for the download.
export async function statementAll(accountId: string, o: Omit<StatementOpts, "page">) {
  return fetchAll(async (limit, offset) => {
    const res = await financeClient.listAccountEntries({
      accountId,
      fromUnix: BigInt(o.from),
      toUnix: BigInt(o.to),
      kinds: [...(o.kinds ?? [])],
      actorId: o.actorId ?? "",
      limit,
      offset,
    });
    return { rows: await statementRows(res.entries), total: res.total };
  });
}

// useAccountActors: the people the Oleh filter offers (everyone who moved
// money on this account, by name).
export function useAccountActors(accountId: string) {
  return useQuery({
    queryKey: ["money", "actors", accountId] as const,
    queryFn: async () => (await financeClient.listAccountActors({ accountId })).actors,
    enabled: !!accountId,
  });
}

// useLedger: the movements of [from, to), newest first (the likely causes).
export function useLedger(accountId: string, from: number, to: number, enabled = true) {
  return useQuery({
    queryKey: moneyKeys.ledger(accountId, from, to),
    queryFn: async () =>
      statementRows(
        (await financeClient.listAccountEntries({ accountId, fromUnix: BigInt(from), toUnix: BigInt(to), limit: LEDGER_LIMIT })).entries,
      ),
    enabled: enabled && !!accountId,
  });
}

// useWarehouseAccounts: each warehouse's takings accounts (cash and non-cash
// sales post into them).
export function useWarehouseAccounts(enabled = true) {
  return useQuery({ queryKey: moneyKeys.warehouseAccounts, queryFn: takingsAccounts, enabled });
}

const DAY = 24 * 60 * 60;

// useBalanceAt: the app's balance AT a moment, as the server's
// reconciliation takes it (every row with occurred_at <= at): the account's
// closing balance of a report window ending one second later.
export function useBalanceAt(accountId: string, at: number, enabled = true) {
  return useQuery({
    queryKey: moneyKeys.balanceAt(accountId, at),
    queryFn: async () => {
      const res = await financeClient.getFinanceReport({
        fromUnix: BigInt(at + 1 - DAY),
        toUnix: BigInt(at + 1),
        accountIds: [accountId],
      });
      const row = res.accounts.find((a) => a.accountId === accountId);
      return Number(row?.closingBalance ?? res.total?.closingBalance ?? 0n);
    },
    enabled: enabled && !!accountId,
  });
}

// useRecap: money in and out per day (or per month) over [from, to), for one
// account or (accountId "") every account, archived ones included
// (GetFinanceReport, Rekap).
export function useRecap(accountId: string, from: number, to: number, monthly: boolean) {
  return useQuery({
    queryKey: moneyKeys.recap(accountId, from, to, monthly),
    queryFn: () =>
      financeClient.getFinanceReport({
        fromUnix: BigInt(from),
        toUnix: BigInt(to),
        accountIds: accountId ? [accountId] : [],
        granularity: monthly ? ReportGranularity.MONTH : ReportGranularity.DAY,
      }),
    placeholderData: keepPreviousData,
  });
}

export const RECON_PAGE = 10;

// useReconciliations: one page of an account's checks, newest first.
export function useReconciliations(accountId: string, page: number) {
  return useQuery({
    queryKey: moneyKeys.recons(accountId, page),
    queryFn: async () => {
      const res = await financeClient.listReconciliations({ accountId, limit: RECON_PAGE, offset: page * RECON_PAGE });
      return { rows: res.reconciliations, total: res.total };
    },
    placeholderData: keepPreviousData,
    enabled: !!accountId,
  });
}

// useFinanceCategories: both lists (income and expense), the archived ones
// too when asked; ordered by kind, then name (the server's order).
export function useFinanceCategories(includeArchived = false, enabled = true) {
  return useQuery({
    queryKey: moneyKeys.categories(includeArchived),
    queryFn: async (): Promise<MoneyCategory[]> =>
      (await financeClient.listFinanceCategories({ limit: ALL_LIMIT, includeArchived })).categories.map(categoryOf),
    enabled,
  });
}

export function useInvalidateMoney() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: moneyKeys.all });
}

// The writes below are silent (no global toast): the dialogs and panels show
// a refusal on the field it belongs to, or raise the toast themselves.
const silent = { meta: { silentError: true } };

export type SaveAccountInput =
  | { id?: undefined; create: MessageInitShape<typeof CreateAccountRequestSchema> }
  | { id: string; update: MessageInitShape<typeof UpdateAccountRequestSchema> };

export function useSaveAccount() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: async (input: SaveAccountInput) => {
      const res = input.id === undefined ? await financeClient.createAccount(input.create) : await financeClient.updateAccount(input.update);
      return accountOf(res.account!);
    },
    onSuccess: () => invalidate(),
    ...silent,
  });
}

// Archive / restore run inside confirm() or a menu; their refusal
// (finance.balance_not_zero, finance.account_in_use) is the global toast,
// worded from the shared token catalog.
export function useArchiveAccount() {
  const invalidate = useInvalidateMoney();
  return useMutation({ mutationFn: (id: string) => financeClient.archiveAccount({ id }), onSuccess: () => invalidate() });
}

export function useUnarchiveAccount() {
  const invalidate = useInvalidateMoney();
  return useMutation({ mutationFn: (id: string) => financeClient.restoreAccount({ id }), onSuccess: () => invalidate() });
}

// useSetOpeningBalance is "Saldo awal" on an existing account (v2.0.3): the
// dialog shows a refusal on its field.
export function useSetOpeningBalance() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof SetOpeningBalanceRequestSchema>) => financeClient.setOpeningBalance(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useRecordCapital() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof RecordCapitalRequestSchema>) => financeClient.recordCapital(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useRecordIncome() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof RecordIncomeRequestSchema>) => financeClient.recordIncome(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useRecordExpense() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof RecordExpenseRequestSchema>) => financeClient.recordExpense(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

// useReverseEntry: Batalkan transaksi (both rows stay on the statement).
export function useReverseEntry() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ReverseEntryRequestSchema>) => financeClient.reverseEntry(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

// The category editor's writes. Every one refreshes the lists (and the
// statement, whose rows show the category's name).
export type CategoryWrite =
  | { op: "create"; kind: CategoryKindName; name: string }
  | { op: "rename"; id: string; name: string }
  | { op: "archive" | "restore"; id: string };

export function useCategoryWrite() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: async (w: CategoryWrite) => {
      switch (w.op) {
        case "create":
          return categoryOf((await financeClient.createFinanceCategory({ kind: wireCategoryKind[w.kind], name: w.name })).category!);
        case "rename":
          return categoryOf((await financeClient.updateFinanceCategory({ id: w.id, name: w.name })).category!);
        case "archive":
          return categoryOf((await financeClient.archiveFinanceCategory({ id: w.id })).category!);
        case "restore":
          return categoryOf((await financeClient.restoreFinanceCategory({ id: w.id })).category!);
      }
    },
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useTransfer() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof TransferFundsRequestSchema>) => financeClient.transferFunds(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useReconcile() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ReconcileAccountRequestSchema>) => financeClient.reconcileAccount(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}

export function useSetWarehouseAccounts() {
  const invalidate = useInvalidateMoney();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof SetWarehouseAccountsRequestSchema>) => financeClient.setWarehouseAccounts(req),
    onSuccess: () => invalidate(),
    ...silent,
  });
}
