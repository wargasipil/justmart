import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { MessageInitShape } from "@bufbuild/protobuf";

import { financeClient } from "../lib/clients";
import {
  AccountType,
  type EntryKind,
  type ReportGranularity,
  ArchiveAccountRequestSchema,
  CreateAccountRequestSchema,
  ReconcileAccountRequestSchema,
  RecordCapitalRequestSchema,
  RestoreAccountRequestSchema,
  SetWarehouseAccountsRequestSchema,
  TransferFundsRequestSchema,
  UpdateAccountRequestSchema,
} from "../gen/finance_iface/v1/finance_pb";
import { ALL_LIMIT, DEFAULT_PAGE_SIZE, keepPageData } from "../lib/pagination";

// Keuangan (financial accounts). Reads are OWNER + PHARMACIST; every write is
// OWNER only (see canManageFinance). Sales, refunds and supplier payments post
// to the accounts on their own, server-side, through the event bus — which is
// why every finance read here is invalidated by the purchasing payment
// mutation too, and why balances can change under a page the user didn't touch.

export type AccountsQueryOpts = {
  query?: string;
  /** UNSPECIFIED = every type. */
  type?: AccountType;
  includeArchived?: boolean;
  page?: number;
  pageSize?: number;
};

export type AccountsSummaryOpts = Required<Omit<AccountsQueryOpts, "page" | "pageSize">>;

export type AccountEntriesOpts = {
  kinds?: EntryKind[];
  fromUnix?: number;
  toUnix?: number;
  page?: number;
  pageSize?: number;
};

export type FinanceReportOpts = {
  fromUnix: number;
  toUnix: number;
  granularity: ReportGranularity;
  accountIds: string[];
};

export const financeKeys = {
  all: ["finance"] as const,
  accounts: (opts: Required<AccountsQueryOpts>) => [...financeKeys.all, "accounts", opts] as const,
  // Paging is deliberately absent: the tiles cover every matching account, so
  // paging through the table must not refetch them.
  accountsSummary: (opts: AccountsSummaryOpts) => [...financeKeys.all, "accountsSummary", opts] as const,
  account: (id: string) => [...financeKeys.all, "account", id] as const,
  entries: (accountId: string, opts: Required<AccountEntriesOpts>) =>
    [...financeKeys.all, "entries", accountId, opts] as const,
  report: (opts: FinanceReportOpts) => [...financeKeys.all, "report", opts] as const,
  warehouseAccounts: () => [...financeKeys.all, "warehouseAccounts"] as const,
};

/** Every finance read + the account-name refs (a rename changes them). */
export function invalidateFinance(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: financeKeys.all });
  void qc.invalidateQueries({ queryKey: ["accountRefs"] });
}

// ---------- Accounts ----------

// Server-paginated. Returns { rows, total }.
export function useAccountsQuery(opts: AccountsQueryOpts = {}) {
  const {
    query = "",
    type = AccountType.UNSPECIFIED,
    includeArchived = false,
    page = 0,
    pageSize = DEFAULT_PAGE_SIZE,
  } = opts;
  const key = financeKeys.accounts({ query, type, includeArchived, page, pageSize });
  const q = useQuery({
    queryKey: key,
    placeholderData: keepPageData(key),
    queryFn: async () => {
      const res = await financeClient.listAccounts({
        query,
        type,
        includeArchived,
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.accounts, total: res.total };
    },
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

/**
 * The tile row above the account list: total / cash / bank / e-wallet balance,
 * the account count and how many sit below zero — over EVERY account matching
 * the list's filters (server-side, GetAccountsSummary shares ListAccounts'
 * predicate), never a sum of the visible page.
 */
export function useAccountsSummaryQuery(opts: Partial<AccountsSummaryOpts> = {}) {
  const { query = "", type = AccountType.UNSPECIFIED, includeArchived = false } = opts;
  return useQuery({
    queryKey: financeKeys.accountsSummary({ query, type, includeArchived }),
    queryFn: () => financeClient.getAccountsSummary({ query, type, includeArchived }),
  });
}

export function useAccountQuery(id: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.account(id),
    queryFn: async () => {
      const res = await financeClient.getAccount({ id });
      return res.account;
    },
    enabled: enabled && !!id,
  });
}

// Imperative search for <AccountSelect loadOptions>. ACTIVE accounts only — an
// archived account takes no new money, so it is never offered as a target.
export async function searchAccounts(query: string) {
  const res = await financeClient.searchAccounts({ query, limit: 20 });
  return res.accounts;
}

// ---------- Statement ----------

// One account's entries, newest first. Server-paginated; returns { rows, total }.
export function useAccountEntriesQuery(accountId: string, opts: AccountEntriesOpts = {}) {
  const { kinds = [], fromUnix = 0, toUnix = 0, page = 0, pageSize = DEFAULT_PAGE_SIZE } = opts;
  const key = financeKeys.entries(accountId, { kinds, fromUnix, toUnix, page, pageSize });
  const q = useQuery({
    queryKey: key,
    placeholderData: keepPageData(key),
    queryFn: async () => {
      const res = await financeClient.listAccountEntries({
        accountId,
        kinds,
        fromUnix: BigInt(fromUnix),
        toUnix: BigInt(toUnix),
        limit: pageSize,
        offset: page * pageSize,
      });
      return { rows: res.entries, total: res.total };
    },
    enabled: !!accountId,
  });
  return { ...q, rows: q.data?.rows ?? [], total: q.data?.total ?? 0 };
}

// ---------- Report ----------

// Not paginated, like DailyMetric: the range (≤ 366 days) bounds the row count.
export function useFinanceReportQuery(opts: FinanceReportOpts) {
  return useQuery({
    queryKey: financeKeys.report(opts),
    queryFn: () =>
      financeClient.getFinanceReport({
        fromUnix: BigInt(opts.fromUnix),
        toUnix: BigInt(opts.toUnix),
        granularity: opts.granularity,
        accountIds: opts.accountIds,
      }),
  });
}

// ---------- Warehouse takings accounts ----------

/**
 * Where one warehouse's cash and non-cash sales land. There is no single-row
 * Get RPC, so this reads the whole ListWarehouseAccounts page (warehouses are
 * a small bounded set — the same carve-out as useAllWarehousesQuery) and picks
 * the row. `undefined` while loading or when the warehouse is not listed.
 */
export function useWarehouseAccountsQuery(warehouseId: string, enabled = true) {
  return useQuery({
    queryKey: financeKeys.warehouseAccounts(),
    queryFn: async () => {
      const res = await financeClient.listWarehouseAccounts({ limit: ALL_LIMIT, offset: 0 });
      return res.warehouses;
    },
    select: (rows) => rows.find((w) => w.warehouseId === warehouseId),
    enabled: enabled && !!warehouseId,
  });
}

// ---------- Writes (OWNER) ----------

// The account forms route field tokens (finance.name_taken, …) through
// useServerFormErrors, so they opt out of the global toast.
export function useCreateAccountMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof CreateAccountRequestSchema>) => financeClient.createAccount(req),
    onSuccess: () => invalidateFinance(qc),
    meta: { silentError: true },
  });
}

export function useUpdateAccountMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof UpdateAccountRequestSchema>) => financeClient.updateAccount(req),
    onSuccess: () => invalidateFinance(qc),
    meta: { silentError: true },
  });
}

// No silentError: finance.balance_not_zero / finance.account_in_use have no
// field to land on, so the global (translated) toast is the message.
export function useArchiveAccountMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ArchiveAccountRequestSchema>) => financeClient.archiveAccount(req),
    onSuccess: () => invalidateFinance(qc),
  });
}

export function useRestoreAccountMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof RestoreAccountRequestSchema>) => financeClient.restoreAccount(req),
    onSuccess: () => invalidateFinance(qc),
  });
}

export function useTransferFundsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof TransferFundsRequestSchema>) => financeClient.transferFunds(req),
    onSuccess: () => invalidateFinance(qc),
    meta: { silentError: true },
  });
}

export function useRecordCapitalMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof RecordCapitalRequestSchema>) => financeClient.recordCapital(req),
    onSuccess: () => invalidateFinance(qc),
    meta: { silentError: true },
  });
}

export function useReconcileAccountMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof ReconcileAccountRequestSchema>) => financeClient.reconcileAccount(req),
    onSuccess: () => invalidateFinance(qc),
    meta: { silentError: true },
  });
}

export function useSetWarehouseAccountsMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: MessageInitShape<typeof SetWarehouseAccountsRequestSchema>) =>
      financeClient.setWarehouseAccounts(req),
    onSuccess: () => invalidateFinance(qc),
    meta: { silentError: true },
  });
}
