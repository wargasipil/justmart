import {
  AccountStatus,
  type AccountEntry,
  CategoryKind,
  EntryKind,
  AccountType as WireType,
  type FinanceCategory,
  type FinancialAccount,
  type GetAccountsSummaryResponse,
  type ListAccountEntriesResponse,
  type WarehouseAccounts,
} from "@gen/finance_iface/v1/finance_pb";
import type { Role } from "@gen/auth_iface/v1/policy_pb";

export { EntryKind };

// What the Kas & bank screens know of an account and a movement. The server
// is accounting's Keuangan (FinanceService); its FinancialAccount and
// AccountEntry carry less than the screens were designed with, so the
// queries fill these view rows from a few reads and the screens never touch
// the wire types. Pure functions, unit-tested.

export interface MoneyAccount {
  id: string;
  type: WireType;
  name: string;
  provider: string;
  accountNumber: string;
  holder: string;
  // note is the account's description.
  note: string;
  balance: bigint;
  active: boolean;
  // reconciledAt is the last count / reconciliation (unix; 0 = never).
  reconciledAt: bigint;
  createdAt: bigint;
  // Which sales post into it: a warehouse's takings account for cash or for
  // non-cash sales (ListWarehouseAccounts).
  usedForCash: boolean;
  usedForNonCash: boolean;
  // The newest movement (0 = none yet), when the list asked for it.
  lastActivityAt: bigint;
  lastActivityKind: EntryKind;
  lastActivityAmount: bigint;
}

export interface MoneyTxn {
  id: string;
  kind: EntryKind;
  // amount is signed: + money in, - money out.
  amount: bigint;
  balanceAfter: bigint;
  occurredAt: bigint;
  note: string;
  saleNo: string;
  poNo: string;
  // The documents the row came from ("" = none): the sale (a sale, its
  // refund, a credit payment), the restock order (a supplier payment), the
  // fixed asset and the tax payment. The statement links them.
  saleId: string;
  purchaseOrderId: string;
  fixedAssetId: string;
  taxPaymentId: string;
  // otherAccountId is the other side of a transfer ("" otherwise).
  otherAccountId: string;
  otherAccountName: string;
  // groupId links the legs of a transfer (and its fee).
  groupId: string;
  // An income or expense's category (its name as the server keeps it) and
  // who paid or was paid.
  categoryName: string;
  counterparty: string;
  // Batalkan transaksi: reversalOfId is set on the reversing row (the row it
  // undoes), reversedById on a row that was cancelled.
  reversalOfId: string;
  reversedById: string;
  // originalOccurredAt: a sale / refund / supplier payment dated inside a
  // closed period books on the first open day; this is its real date (0 =
  // booked on its own date).
  originalOccurredAt: bigint;
  // Oleh (card HS1): who moved the money (their name and role now); "" =
  // nobody recorded (an automatic entry from before v2.1.0): the screen
  // shows "—".
  actorId: string;
  actorName: string;
  actorRole: Role;
  // Money a supplier paid back (card RF1): the supplier, and for Uang
  // kembali the return it settles ("" for Cairkan saldo).
  supplierId: string;
  supplierName: string;
  purchaseReturnId: string;
  returnNo: string;
}

// The kinds "Batalkan transaksi" can undo: the hand-booked income,
// expenses and owner's money, and a whole transfer (any leg, the fee too).
const REVERSIBLE = new Set<EntryKind>([EntryKind.INCOME, EntryKind.EXPENSE, EntryKind.CAPITAL, EntryKind.TRANSFER, EntryKind.TRANSFER_FEE]);

// reversible: the row can still be cancelled (a reversible kind, not
// cancelled yet, and not itself a cancellation).
export const reversible = (x: Pick<MoneyTxn, "kind" | "reversalOfId" | "reversedById">) =>
  REVERSIBLE.has(x.kind) && !x.reversalOfId && !x.reversedById;

// accountOf turns the server's account into the screens' row.
export function accountOf(a: FinancialAccount, takings: readonly WarehouseAccounts[] = [], lastActivityAt = 0n): MoneyAccount {
  return {
    id: a.id,
    type: a.type,
    name: a.name,
    provider: a.provider,
    accountNumber: a.accountNumber,
    holder: a.holderName,
    note: a.description,
    balance: a.balance,
    active: a.status !== AccountStatus.ARCHIVED,
    reconciledAt: a.reconciledAt,
    createdAt: a.createdAt,
    usedForCash: takings.some((w) => w.cashAccountId === a.id),
    usedForNonCash: takings.some((w) => w.nonCashAccountId === a.id),
    lastActivityAt,
    lastActivityKind: EntryKind.UNSPECIFIED,
    lastActivityAmount: 0n,
  };
}

// txnOf turns an entry into a statement row; names maps the other accounts
// of transfers (ResolveAccounts) to their names.
export function txnOf(e: AccountEntry, names: ReadonlyMap<string, string> = new Map()): MoneyTxn {
  return {
    id: e.id,
    kind: e.kind,
    amount: e.amount,
    balanceAfter: e.balanceAfter,
    occurredAt: e.occurredAt,
    note: e.note,
    saleNo: e.saleNo,
    poNo: e.poNo,
    saleId: e.saleId,
    purchaseOrderId: e.purchaseOrderId,
    fixedAssetId: e.fixedAssetId,
    taxPaymentId: e.taxPaymentId,
    otherAccountId: e.counterAccountId,
    otherAccountName: names.get(e.counterAccountId) ?? "",
    groupId: e.groupId,
    categoryName: e.categoryName,
    counterparty: e.counterparty,
    reversalOfId: e.reversalOfId,
    reversedById: e.reversedById,
    originalOccurredAt: e.originalOccurredAt,
    actorId: e.actorId,
    actorName: e.actorName,
    actorRole: e.actorRole,
    supplierId: e.supplierId,
    supplierName: e.supplierName,
    purchaseReturnId: e.purchaseReturnId,
    returnNo: e.returnNo,
  };
}

// MoneyCategory is a category of other income or of expenses (Kategori
// transaksi), as the pickers and the editor show it.
export type CategoryKindName = "income" | "expense";
export interface MoneyCategory {
  id: string;
  kind: CategoryKindName;
  name: string;
  active: boolean;
}

export const categoryOf = (c: FinanceCategory): MoneyCategory => ({
  id: c.id,
  kind: c.kind === CategoryKind.INCOME ? "income" : "expense",
  name: c.name,
  active: c.active,
});

export const wireCategoryKind: Record<CategoryKindName, CategoryKind> = {
  income: CategoryKind.INCOME,
  expense: CategoryKind.EXPENSE,
};

// Totals is the totals bar: all the money, then per type.
export interface Totals {
  total: bigint;
  cash: bigint;
  bank: bigint;
  wallet: bigint;
}

export const totalsOf = (s: GetAccountsSummaryResponse): Totals => ({
  total: s.totalBalance,
  cash: s.cashBalance,
  bank: s.bankBalance,
  wallet: s.ewalletBalance,
});

// monthFlows is a month's money in and money out (out as a positive number),
// as the server adds them up over EVERY movement of the month
// (ListAccountEntries sum_in / sum_out), never from a page of rows: a page is
// capped at 1000 and a busy till moves more than that in a month (v2.0.2).
// The server leaves a cancelled row and its cancellation out: they undo each
// other (Batalkan transaksi).
export function monthFlows(res: Pick<ListAccountEntriesResponse, "sumIn" | "sumOut">): { monthIn: bigint; monthOut: bigint } {
  return { monthIn: res.sumIn, monthOut: res.sumOut };
}

const DAY = 24 * 60 * 60;

// checkDays: how long an account may go unchecked before the page warns: a
// cash drawer is counted weekly, a bank or wallet reconciled monthly.
export const checkDays = (type: WireType) => (type === WireType.CASH ? 7 : 30);

// reconcileDue: an active account not checked (or, never checked, not
// opened) within its checkDays.
export function reconcileDue(a: Pick<MoneyAccount, "type" | "active" | "reconciledAt" | "createdAt">, since: bigint, nowSec: number): boolean {
  if (!a.active) return false;
  const last = Number(a.reconciledAt || since || a.createdAt);
  return last > 0 && nowSec - last > checkDays(a.type) * DAY;
}

// OUTSIDE_ACCOUNT is the value of AccountSelect's "outside the accounts"
// choice (paid with money that is in no Kas & bank account, e.g. the owner's
// own; the Pay dialog offers it to the owner).
export const OUTSIDE_ACCOUNT = "__outside";
