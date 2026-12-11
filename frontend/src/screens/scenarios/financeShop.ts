import { create, clone } from "@bufbuild/protobuf";
import { Code } from "@connectrpc/connect";
import type { HttpHandler } from "msw";

import {
  FinanceService,
  AccountEntry,
  AccountStatus,
  AccountType,
  CapitalDirection,
  EntryKind,
  FinancialAccount,
  AccountEntrySchema,
  FinancialAccountSchema,
  WarehouseAccountsSchema,
} from "../../gen/finance_iface/v1/finance_pb";
import {
  FIN_ACCOUNTS,
  FIN_ENTRIES,
  WAREHOUSE_ACCOUNTS,
  filterAccounts,
  filterEntries,
  financeReport,
  summarizeAccounts,
  warehouseUse,
} from "../../routes/dev/financeFixtures";
import { WAREHOUSES } from "../../routes/dev/fixtures";
import { STORY_USERS } from "../../routes/dev/storyDecorators";
import { mockRpc, rpcError } from "../../routes/dev/storyMocks";

// The fake Keuangan server behind the finance page stories — one writeable
// copy of the ledger plus a handler for every FinanceService RPC. The states
// and their prose live in scenarios/finance*.tsx; this file is only "the
// server".
//
// WHY IT WRITES. Every action on the account page invalidates the finance
// keys, so against a canned read a transfer would refetch the same balance
// back and look broken. Here a transfer posts two linked entries and moves both
// balances, capital in/out posts one, reconcile posts the difference as an
// ADJUSTMENT and stamps the account, archive/restore flip the status — and the
// list tiles, the statement and the report all re-read the same ledger.
//
// The server's REFUSALS are mirrored, not waved through, because they are half
// of what these pages show: finance.name_taken (case-insensitive, archived
// accounts included), finance.account_number_required for a bank/e-wallet,
// finance.balance_not_zero / finance.account_in_use on archive,
// finance.same_account, finance.note_required on a differing reconcile,
// finance.account_archived, finance.date_in_future and the report's range
// tokens — all as the stable token, which serverErrors.ts translates.

const DEFAULT_LIMIT = 25;
const MAX_REPORT_DAYS = 366;

type Shop = {
  accounts: FinancialAccount[];
  entries: AccountEntry[];
  links: Record<string, { cash: string; nonCash: string }>;
  nextId: number;
};

/** A fresh, independently mutable copy of the ledger (or an empty install). */
export function newFinanceShop(opts: { empty?: boolean } = {}): Shop {
  return {
    accounts: opts.empty ? [] : FIN_ACCOUNTS.map((a) => clone(FinancialAccountSchema, a)),
    entries: opts.empty ? [] : FIN_ENTRIES.map((e) => clone(AccountEntrySchema, e)),
    links: opts.empty
      ? {}
      : Object.fromEntries(Object.entries(WAREHOUSE_ACCOUNTS).map(([k, v]) => [k, { ...v }])),
    nextId: 1,
  };
}

const nowSec = () => Math.floor(Date.now() / 1000);

function serve(shop: Shop, a: FinancialAccount | undefined): FinancialAccount | undefined {
  if (!a) return undefined;
  const out = clone(FinancialAccountSchema, a);
  out.warehouseUseCount = warehouseUse(shop.links, a.id);
  return out;
}

/** The server's `occurredAt`: 0 = now, the future is refused. */
function when(sec: bigint): number | null {
  if (sec === 0n) return nowSec();
  return Number(sec) > nowSec() + 60 ? null : Number(sec);
}

type PostArgs = Partial<Pick<AccountEntry, "note" | "counterAccountId" | "groupId">> & {
  kind: EntryKind;
  amount: bigint;
  at: number;
};

function post(shop: Shop, acc: FinancialAccount, a: PostArgs): AccountEntry {
  const seq = shop.entries.filter((e) => e.accountId === acc.id).reduce((m, e) => (e.seq > m ? e.seq : m), 0n) + 1n;
  acc.balance += a.amount;
  acc.updatedAt = BigInt(nowSec());
  const e = create(AccountEntrySchema, {
    id: `ent-new-${shop.nextId++}`,
    accountId: acc.id,
    seq,
    kind: a.kind,
    amount: a.amount,
    balanceAfter: acc.balance,
    occurredAt: BigInt(a.at),
    note: a.note ?? "",
    counterAccountId: a.counterAccountId ?? "",
    groupId: a.groupId ?? "",
    actorId: STORY_USERS.owner.id,
    createdAt: BigInt(nowSec()),
  });
  shop.entries.push(e);
  return e;
}

const taken = (shop: Shop, name: string, exceptId = "") =>
  shop.accounts.some((a) => a.id !== exceptId && a.name.toLowerCase() === name.trim().toLowerCase());

function accountReads(shop: Shop): HttpHandler[] {
  return [
    mockRpc(FinanceService, "listAccounts", (req) => {
      const matched = filterAccounts(shop.accounts, req);
      const limit = req.limit > 0 ? req.limit : DEFAULT_LIMIT;
      return {
        accounts: matched.slice(req.offset, req.offset + limit).map((a) => serve(shop, a)!),
        total: matched.length,
      };
    }),
    mockRpc(FinanceService, "getAccountsSummary", (req) => summarizeAccounts(filterAccounts(shop.accounts, req))),
    mockRpc(FinanceService, "getAccount", (req) => {
      const a = shop.accounts.find((x) => x.id === req.id);
      return a ? { account: serve(shop, a) } : rpcError(Code.NotFound, "finance.account_not_found");
    }),
    mockRpc(FinanceService, "searchAccounts", (req) => ({
      accounts: filterAccounts(shop.accounts, { query: req.query, includeArchived: req.includeArchived })
        .slice(0, req.limit || 20)
        .map((a) => serve(shop, a)!),
    })),
    // Includes archived rows, like the server: history keeps its names.
    mockRpc(FinanceService, "resolveAccounts", (req) => ({
      accounts: shop.accounts
        .filter((a) => req.ids.includes(a.id))
        .map((a) => ({ id: a.id, name: a.name, type: a.type, status: a.status })),
    })),
    mockRpc(FinanceService, "listAccountEntries", (req) => {
      if (!shop.accounts.some((a) => a.id === req.accountId)) return rpcError(Code.NotFound, "finance.account_not_found");
      const matched = filterEntries(shop.entries, req);
      const limit = req.limit > 0 ? req.limit : DEFAULT_LIMIT;
      return { entries: matched.slice(req.offset, req.offset + limit), total: matched.length };
    }),
    mockRpc(FinanceService, "getFinanceReport", (req) => {
      if (req.fromUnix <= 0n || req.toUnix <= req.fromUnix) return rpcError(Code.InvalidArgument, "finance.range_invalid");
      if (Number(req.toUnix - req.fromUnix) > (MAX_REPORT_DAYS + 1) * 86_400) {
        return rpcError(Code.InvalidArgument, "finance.range_too_long");
      }
      return financeReport(shop.entries, req);
    }),
    mockRpc(FinanceService, "listWarehouseAccounts", () => ({
      warehouses: WAREHOUSES.map(
        (w) =>
          create(WarehouseAccountsSchema, {
            warehouseId: w.id,
            warehouseCode: w.code,
            warehouseName: w.name,
            cashAccountId: shop.links[w.id]?.cash ?? "",
            nonCashAccountId: shop.links[w.id]?.nonCash ?? "",
          }),
      ),
      total: WAREHOUSES.length,
    })),
  ];
}

function accountWrites(shop: Shop): HttpHandler[] {
  const find = (id: string) => shop.accounts.find((a) => a.id === id);
  return [
    mockRpc(FinanceService, "createAccount", (req) => {
      if (req.type === AccountType.UNSPECIFIED) return rpcError(Code.InvalidArgument, "finance.type_required");
      const name = req.name.trim();
      if (!name) return rpcError(Code.InvalidArgument, "finance.name_required");
      const isCash = req.type === AccountType.CASH;
      if (!isCash && !req.accountNumber.trim()) {
        return rpcError(Code.InvalidArgument, "finance.account_number_required");
      }
      if (taken(shop, name)) return rpcError(Code.AlreadyExists, "finance.name_taken");
      if (req.openingBalance < 0n) return rpcError(Code.InvalidArgument, "finance.opening_negative");
      const at = when(req.openingOn);
      if (at == null) return rpcError(Code.InvalidArgument, "finance.date_in_future");
      const acc = create(FinancialAccountSchema, {
        id: `acc-new-${shop.nextId++}`,
        type: req.type,
        name,
        provider: req.provider.trim(),
        accountNumber: isCash ? "" : req.accountNumber.trim(),
        holderName: req.holderName.trim(),
        description: req.description.trim(),
        status: AccountStatus.ACTIVE,
        createdAt: BigInt(nowSec()),
        updatedAt: BigInt(nowSec()),
      });
      shop.accounts.push(acc);
      if (req.openingBalance > 0n) post(shop, acc, { kind: EntryKind.OPENING_BALANCE, amount: req.openingBalance, at });
      return { account: serve(shop, acc) };
    }),
    mockRpc(FinanceService, "updateAccount", (req) => {
      const acc = find(req.id);
      if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
      const name = req.name.trim();
      if (!name) return rpcError(Code.InvalidArgument, "finance.name_required");
      const isCash = acc.type === AccountType.CASH;
      if (!isCash && !req.accountNumber.trim()) {
        return rpcError(Code.InvalidArgument, "finance.account_number_required");
      }
      if (taken(shop, name, acc.id)) return rpcError(Code.AlreadyExists, "finance.name_taken");
      acc.name = name;
      acc.provider = req.provider.trim();
      acc.accountNumber = isCash ? "" : req.accountNumber.trim();
      acc.holderName = req.holderName.trim();
      acc.description = req.description.trim();
      return { account: serve(shop, acc) };
    }),
    mockRpc(FinanceService, "archiveAccount", (req) => {
      const acc = find(req.id);
      if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
      if (acc.balance !== 0n) return rpcError(Code.FailedPrecondition, "finance.balance_not_zero");
      if (warehouseUse(shop.links, acc.id) > 0) return rpcError(Code.FailedPrecondition, "finance.account_in_use");
      acc.status = AccountStatus.ARCHIVED;
      return { account: serve(shop, acc) };
    }),
    mockRpc(FinanceService, "restoreAccount", (req) => {
      const acc = find(req.id);
      if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
      acc.status = AccountStatus.ACTIVE;
      return { account: serve(shop, acc) };
    }),
    mockRpc(FinanceService, "transferFunds", (req) => {
      if (req.fromAccountId === req.toAccountId) return rpcError(Code.InvalidArgument, "finance.same_account");
      if (req.amount <= 0n) return rpcError(Code.InvalidArgument, "finance.amount_invalid");
      const at = when(req.occurredOn);
      if (at == null) return rpcError(Code.InvalidArgument, "finance.date_in_future");
      const from = find(req.fromAccountId);
      const to = find(req.toAccountId);
      if (!from || !to) return rpcError(Code.NotFound, "finance.account_not_found");
      if (from.status !== AccountStatus.ACTIVE || to.status !== AccountStatus.ACTIVE) {
        return rpcError(Code.FailedPrecondition, "finance.account_archived");
      }
      const groupId = `grp-${shop.nextId++}`;
      const note = req.note.trim();
      return {
        fromEntry: post(shop, from, { kind: EntryKind.TRANSFER, amount: -req.amount, at, note, groupId, counterAccountId: to.id }),
        toEntry: post(shop, to, { kind: EntryKind.TRANSFER, amount: req.amount, at, note, groupId, counterAccountId: from.id }),
      };
    }),
    mockRpc(FinanceService, "recordCapital", (req) => {
      if (req.amount <= 0n) return rpcError(Code.InvalidArgument, "finance.amount_invalid");
      if (req.direction === CapitalDirection.UNSPECIFIED) return rpcError(Code.InvalidArgument, "finance.direction_required");
      const at = when(req.occurredOn);
      if (at == null) return rpcError(Code.InvalidArgument, "finance.date_in_future");
      const acc = find(req.accountId);
      if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
      if (acc.status !== AccountStatus.ACTIVE) return rpcError(Code.FailedPrecondition, "finance.account_archived");
      const amount = req.direction === CapitalDirection.IN ? req.amount : -req.amount;
      return { entry: post(shop, acc, { kind: EntryKind.CAPITAL, amount, at, note: req.note.trim() }) };
    }),
    mockRpc(FinanceService, "reconcileAccount", (req) => {
      const acc = find(req.accountId);
      if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
      if (acc.status !== AccountStatus.ACTIVE) return rpcError(Code.FailedPrecondition, "finance.account_archived");
      const difference = req.actualBalance - acc.balance;
      const note = req.note.trim();
      if (difference !== 0n && !note) return rpcError(Code.InvalidArgument, "finance.note_required");
      const entry =
        difference !== 0n ? post(shop, acc, { kind: EntryKind.ADJUSTMENT, amount: difference, at: nowSec(), note }) : undefined;
      acc.reconciledAt = BigInt(nowSec());
      return { difference, entry, account: serve(shop, acc) };
    }),
    mockRpc(FinanceService, "setWarehouseAccounts", (req) => {
      const wh = WAREHOUSES.find((w) => w.id === req.warehouseId);
      if (!wh) return rpcError(Code.NotFound, "finance.warehouse_not_found");
      for (const id of [req.cashAccountId, req.nonCashAccountId]) {
        if (!id) continue;
        const acc = find(id);
        if (!acc) return rpcError(Code.NotFound, "finance.account_not_found");
        if (acc.status !== AccountStatus.ACTIVE) return rpcError(Code.FailedPrecondition, "finance.account_archived");
      }
      shop.links[wh.id] = { cash: req.cashAccountId, nonCash: req.nonCashAccountId };
      return {
        warehouse: {
          warehouseId: wh.id,
          warehouseCode: wh.code,
          warehouseName: wh.name,
          cashAccountId: req.cashAccountId,
          nonCashAccountId: req.nonCashAccountId,
        },
      };
    }),
  ];
}

/** Every FinanceService RPC over one fresh (or given) ledger. */
export function financeHandlers(shop = newFinanceShop()): HttpHandler[] {
  return [...accountReads(shop), ...accountWrites(shop)];
}

/** Only the reads — for a role story, where a write firing must fail by name. */
export function financeReadHandlers(shop = newFinanceShop()): HttpHandler[] {
  return accountReads(shop);
}
