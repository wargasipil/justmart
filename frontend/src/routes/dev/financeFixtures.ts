import { create } from "@bufbuild/protobuf";
import {
  AccountEntry,
  AccountStatus,
  AccountType,
  EntryKind,
  FinancialAccount,
  GetAccountsSummaryResponse,
  ReportGranularity,
  AccountEntrySchema,
  FinanceReportAccountRowSchema,
  FinanceReportRowSchema,
  FinancialAccountSchema,
  GetAccountsSummaryResponseSchema,
} from "../../gen/finance_iface/v1/finance_pb";
import { POStatus } from "../../gen/purchasing_iface/v1/order_pb";
import { SupplierPayment, SupplierPaymentSchema } from "../../gen/purchasing_iface/v1/payment_pb";
import { PURCHASE_ORDERS } from "./restockFixtures";
import { STORY_USERS } from "./storyDecorators";

// The Keuangan ledger behind the finance page stories (and the restock order's
// payment history): five live accounts plus one archived, and ~2 months of
// entries — daily takings, weekly bank deposits, supplier payments, a refund,
// capital in and out, one reconcile adjustment.
//
// Everything is DERIVED, not transcribed. The entries are generated in time
// order and folded per account, so every balance_after is the running sum, an
// account's balance IS its last balance_after, and the report a story computes
// (`financeReport`) adds up to the same closing figures the list shows. Dates
// are relative to now (local days), so "this month" always has data.
//
// The supplier payments are the restock fixtures' own paid orders: each order
// with paid_amount > 0 gets one payment row (SUPPLIER_PAYMENTS), some from an
// account (those post a SUPPLIER_PAYMENT entry here) and one paid outside the
// accounts, so the PO page's payment history and an account's statement tell
// the same story.

const nowSec = () => Math.floor(Date.now() / 1000);

/** Unix seconds of local midnight `n` days ago, plus `hour` hours. */
function at(n: number, hour: number): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - n);
  return Math.floor(d.getTime() / 1000) + hour * 3600;
}

// --- accounts ----------------------------------------------------------------

type AccountSeed = {
  id: string;
  type: AccountType;
  name: string;
  provider?: string;
  accountNumber?: string;
  holderName?: string;
  description?: string;
  archived?: boolean;
  createdDaysAgo: number;
  reconciledDaysAgo?: number;
  opening: bigint;
};

const SEEDS: AccountSeed[] = [
  {
    id: "acc-kas-main",
    type: AccountType.CASH,
    name: "Kas Toko Utama",
    description: "Laci kasir Gudang Utama",
    createdDaysAgo: 62,
    reconciledDaysAgo: 9,
    opening: 2_000_000n,
  },
  {
    id: "acc-kas-tk2",
    type: AccountType.CASH,
    name: "Kas Cabang Sudirman",
    description: "Laci kasir cabang",
    createdDaysAgo: 62,
    opening: 1_000_000n,
  },
  {
    id: "acc-bca",
    type: AccountType.BANK,
    name: "BCA Operasional",
    provider: "BCA",
    accountNumber: "8730125566",
    holderName: "Budi Santoso",
    createdDaysAgo: 62,
    opening: 0n, // filled by capital in below
  },
  {
    id: "acc-mandiri",
    type: AccountType.BANK,
    name: "Mandiri Tabungan",
    provider: "Mandiri",
    accountNumber: "1370012345678",
    holderName: "Budi Santoso",
    description: "Cadangan, jarang dipakai",
    createdDaysAgo: 61,
    opening: 15_000_000n,
  },
  {
    id: "acc-qris",
    type: AccountType.EWALLET,
    name: "QRIS GoPay Merchant",
    provider: "GoPay",
    accountNumber: "ID1020304050607",
    holderName: "Toko Budi",
    createdDaysAgo: 60,
    opening: 0n,
  },
  {
    id: "acc-ovo",
    type: AccountType.EWALLET,
    name: "OVO Toko",
    provider: "OVO",
    accountNumber: "081234567890",
    holderName: "Toko Budi",
    description: "Dipakai bayar pemasok kecil",
    createdDaysAgo: 58,
    opening: 300_000n, // then a bigger supplier payment: below zero

  },
  {
    id: "acc-old",
    type: AccountType.CASH,
    name: "Kas Lama",
    description: "Laci lama, sudah tidak dipakai",
    archived: true,
    createdDaysAgo: 61,
    opening: 0n,
  },
];

// Which accounts each fixture warehouse posts its takings to (fixtures.ts
// WAREHOUSES: wh-main, wh-toko2).
export const WAREHOUSE_ACCOUNTS: Record<string, { cash: string; nonCash: string }> = {
  "wh-main": { cash: "acc-kas-main", nonCash: "acc-qris" },
  "wh-toko2": { cash: "acc-kas-tk2", nonCash: "acc-bca" },
};

// --- supplier payments (shared with the restock shop) -----------------------

// Which account paid which order. Only orders paid inside the ledger's ~2
// months are booked; everything older was paid before Keuangan existed, so it
// is "outside the accounts" (recorded, nothing posted) — as is po-credit, the
// one recent payment made in cash from the owner's pocket. po-received (10
// days ago, inside the statement's default 30 days) is the supplier payment
// that took OVO Toko below zero.
const PAID_FROM: Record<string, string> = {
  "po-received": "acc-ovo",
  "po-closed": "acc-bca",
  "po-credit": "",
  "po-f1": "acc-mandiri",
  "po-f2": "acc-bca",
};

/**
 * One recorded payment per restock fixture order that has been paid, paid on
 * the day it arrived (or was created).
 */
export const SUPPLIER_PAYMENTS: SupplierPayment[] = PURCHASE_ORDERS.filter(
  (po) => po.paidAmount > 0n && po.status !== POStatus.PO_STATUS_VOIDED,
).map((po, i) => {
  const when = Number(po.receivedAt || po.createdAt) || at(20, 10);
  return create(SupplierPaymentSchema, {
    id: `pay-${po.id}`,
    purchaseOrderId: po.id,
    amount: po.paidAmount,
    accountId: PAID_FROM[po.id] ?? "",
    paidAt: BigInt(Math.min(when + 2 * 3600, nowSec() - 60)),
    note: i % 3 === 0 ? "Transfer lunas" : "",
    userId: i % 2 === 0 ? STORY_USERS.owner.id : STORY_USERS.admin.id,
    createdAt: BigInt(Math.min(when + 2 * 3600, nowSec() - 60)),
  });
});

const PO_NO = new Map(PURCHASE_ORDERS.map((po) => [po.id, po.poNo]));

// --- the ledger --------------------------------------------------------------

type Move = {
  account: string;
  at: number;
  kind: EntryKind;
  amount: bigint;
  note?: string;
  counter?: string;
  group?: string;
  saleId?: string;
  saleNo?: string;
  poId?: string;
  paymentId?: string;
  warehouseId?: string;
  actor?: string;
};

function buildMoves(): Move[] {
  const moves: Move[] = [];
  const owner = STORY_USERS.owner.id;

  for (const s of SEEDS) {
    if (s.opening > 0n) {
      moves.push({ account: s.id, at: at(s.createdDaysAgo, 8), kind: EntryKind.OPENING_BALANCE, amount: s.opening, actor: owner });
    }
  }
  // The owner's starting capital into the bank.
  moves.push({ account: "acc-bca", at: at(60, 9), kind: EntryKind.CAPITAL, amount: 60_000_000n, note: "Modal awal", actor: owner });

  // Daily takings, both warehouses, cash and non-cash.
  let saleNo = 1;
  const sale = (account: string, n: number, hour: number, amount: bigint, warehouseId: string) => {
    const no = saleNo++;
    moves.push({
      account,
      at: n === 0 ? Math.min(at(0, hour), nowSec() - 1800) : at(n, hour),
      kind: EntryKind.SALE,
      amount,
      saleId: `sale-${no}`,
      saleNo: `INV-${String(no).padStart(5, "0")}`,
      warehouseId,
    });
  };
  for (let n = 55; n >= 0; n--) {
    const wobble = BigInt(((n * 37) % 11) * 45_000);
    sale("acc-kas-main", n, 20, 1_150_000n + wobble, "wh-main");
    sale("acc-qris", n, 21, 420_000n + wobble / 2n, "wh-main");
    if (n % 2 === 0) sale("acc-kas-tk2", n, 19, 640_000n + wobble / 3n, "wh-toko2");
    if (n % 3 === 0) sale("acc-bca", n, 19, 310_000n, "wh-toko2");
    // Weekly: the main till's cash goes to the bank.
    if (n % 7 === 3) {
      const g = `trf-${n}`;
      const amt = 6_000_000n;
      moves.push({ account: "acc-kas-main", at: at(n, 21) + 1800, kind: EntryKind.TRANSFER, amount: -amt, counter: "acc-bca", group: g, note: "Setor bank", actor: owner });
      moves.push({ account: "acc-bca", at: at(n, 21) + 1800, kind: EntryKind.TRANSFER, amount: amt, counter: "acc-kas-main", group: g, note: "Setor bank", actor: owner });
    }
    // Weekly: QRIS settles into BCA.
    if (n % 7 === 5) {
      const g = `trf-q-${n}`;
      const amt = 2_500_000n;
      moves.push({ account: "acc-qris", at: at(n, 22), kind: EntryKind.TRANSFER, amount: -amt, counter: "acc-bca", group: g, note: "Pencairan QRIS", actor: owner });
      moves.push({ account: "acc-bca", at: at(n, 22), kind: EntryKind.TRANSFER, amount: amt, counter: "acc-qris", group: g, note: "Pencairan QRIS", actor: owner });
    }
  }
  // A refund, the owner's prive, one reconcile adjustment.
  moves.push({ account: "acc-kas-main", at: at(12, 15), kind: EntryKind.SALE_REFUND, amount: -185_000n, saleId: "sale-31", saleNo: "INV-00031", warehouseId: "wh-main" });
  moves.push({ account: "acc-kas-main", at: at(20, 17), kind: EntryKind.CAPITAL, amount: -1_500_000n, note: "Prive pemilik", actor: owner });
  moves.push({ account: "acc-kas-main", at: at(9, 22), kind: EntryKind.ADJUSTMENT, amount: -12_500n, note: "Selisih hitung kas", actor: owner });

  // Supplier payments from an account post out of it.
  for (const p of SUPPLIER_PAYMENTS) {
    if (!p.accountId) continue;
    moves.push({
      account: p.accountId,
      at: Number(p.paidAt),
      kind: EntryKind.SUPPLIER_PAYMENT,
      amount: -p.amount,
      poId: p.purchaseOrderId,
      paymentId: p.id,
      note: p.note,
    });
  }
  return moves.sort((a, b) => a.at - b.at);
}

/** Fold the moves into entries (seq + balance_after per account) and accounts. */
function buildLedger(): { accounts: FinancialAccount[]; entries: AccountEntry[] } {
  const balance = new Map<string, bigint>();
  const seq = new Map<string, bigint>();
  const entries: AccountEntry[] = [];
  buildMoves().forEach((m, i) => {
    const next = (balance.get(m.account) ?? 0n) + m.amount;
    const s = (seq.get(m.account) ?? 0n) + 1n;
    balance.set(m.account, next);
    seq.set(m.account, s);
    entries.push(
      create(AccountEntrySchema, {
        id: `ent-${i + 1}`,
        accountId: m.account,
        seq: s,
        kind: m.kind,
        amount: m.amount,
        balanceAfter: next,
        occurredAt: BigInt(m.at),
        note: m.note ?? "",
        actorId: m.actor ?? "",
        groupId: m.group ?? "",
        counterAccountId: m.counter ?? "",
        saleId: m.saleId ?? "",
        saleNo: m.saleNo ?? "",
        supplierPaymentId: m.paymentId ?? "",
        purchaseOrderId: m.poId ?? "",
        poNo: m.poId ? (PO_NO.get(m.poId) ?? "") : "",
        warehouseId: m.warehouseId ?? "",
        createdAt: BigInt(m.at),
      }),
    );
  });
  const accounts = SEEDS.map(
    (s) =>
      create(FinancialAccountSchema, {
        id: s.id,
        type: s.type,
        name: s.name,
        provider: s.provider ?? "",
        accountNumber: s.accountNumber ?? "",
        holderName: s.holderName ?? "",
        description: s.description ?? "",
        status: s.archived ? AccountStatus.ARCHIVED : AccountStatus.ACTIVE,
        balance: balance.get(s.id) ?? 0n,
        reconciledAt: s.reconciledDaysAgo != null ? BigInt(at(s.reconciledDaysAgo, 22)) : 0n,
        createdAt: BigInt(at(s.createdDaysAgo, 8)),
        updatedAt: BigInt(at(s.createdDaysAgo, 8)),
      }),
  );
  return { accounts, entries };
}

const LEDGER = buildLedger();
/** The accounts, balances derived from their entries. Clone before mutating. */
export const FIN_ACCOUNTS: FinancialAccount[] = LEDGER.accounts;
/** Every entry, oldest first. Clone before mutating. */
export const FIN_ENTRIES: AccountEntry[] = LEDGER.entries;

// --- the server's reads, as functions of the request --------------------------

/** How many warehouses post takings to each account (GetAccount's warehouse_use_count). */
export function warehouseUse(
  links: Record<string, { cash: string; nonCash: string }>,
  accountId: string,
): number {
  return Object.values(links).filter((w) => w.cash === accountId || w.nonCash === accountId).length;
}

/** accountFilters: active only unless asked, type, name/provider/number substring; ordered like the server. */
export function filterAccounts(
  rows: FinancialAccount[],
  req: { query?: string; type?: AccountType; includeArchived?: boolean },
): FinancialAccount[] {
  const q = (req.query ?? "").trim().toLowerCase();
  const order = (t: AccountType) => (t === AccountType.CASH ? 0 : t === AccountType.BANK ? 1 : 2);
  return rows
    .filter((a) => req.includeArchived || a.status === AccountStatus.ACTIVE)
    .filter((a) => !req.type || a.type === req.type)
    .filter((a) => !q || [a.name, a.provider, a.accountNumber].some((s) => s.toLowerCase().includes(q)))
    .sort((a, b) => order(a.type) - order(b.type) || a.name.localeCompare(b.name));
}

/** GetAccountsSummary over the SAME filtered set as the list. */
export function summarizeAccounts(rows: FinancialAccount[]): GetAccountsSummaryResponse {
  const sum = (type?: AccountType) =>
    rows.filter((a) => type == null || a.type === type).reduce((n, a) => n + a.balance, 0n);
  return create(GetAccountsSummaryResponseSchema, {
    totalBalance: sum(),
    cashBalance: sum(AccountType.CASH),
    bankBalance: sum(AccountType.BANK),
    ewalletBalance: sum(AccountType.EWALLET),
    accountCount: rows.length,
    belowZeroCount: rows.filter((a) => a.balance < 0n).length,
  });
}

/** ListAccountEntries: one account, kinds, [from, to) on occurred_at, newest (seq) first. */
export function filterEntries(
  rows: AccountEntry[],
  req: { accountId: string; kinds: EntryKind[]; fromUnix: bigint; toUnix: bigint },
): AccountEntry[] {
  return rows
    .filter((e) => e.accountId === req.accountId)
    .filter((e) => req.kinds.length === 0 || req.kinds.includes(e.kind))
    .filter((e) => req.fromUnix <= 0n || e.occurredAt >= req.fromUnix)
    .filter((e) => req.toUnix <= 0n || e.occurredAt < req.toUnix)
    .sort((a, b) => Number(b.seq - a.seq));
}

const pad = (n: number) => String(n).padStart(2, "0");
function periodKey(sec: number, monthly: boolean): string {
  const d = new Date(sec * 1000);
  return monthly ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}` : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

type MoveField =
  | "openingEntries"
  | "sales"
  | "saleRefunds"
  | "supplierPayments"
  | "transfers"
  | "capital"
  | "adjustments";

const KIND_FIELD: Partial<Record<EntryKind, MoveField>> = {
  [EntryKind.OPENING_BALANCE]: "openingEntries",
  [EntryKind.SALE]: "sales",
  [EntryKind.SALE_REFUND]: "saleRefunds",
  [EntryKind.SUPPLIER_PAYMENT]: "supplierPayments",
  [EntryKind.TRANSFER]: "transfers",
  [EntryKind.CAPITAL]: "capital",
  [EntryKind.ADJUSTMENT]: "adjustments",
};

/**
 * GetFinanceReport over the story ledger: every local day/month in [from, to)
 * (movement or not), each kind's signed total, opening + change = closing, a
 * total row and the per-account closing list — the same arithmetic as the
 * handler, so a story's report agrees with the list's balances.
 */
export function financeReport(
  entries: AccountEntry[],
  req: { fromUnix: bigint; toUnix: bigint; accountIds: string[]; granularity: ReportGranularity },
) {
  const monthly = req.granularity === ReportGranularity.MONTH;
  const from = Number(req.fromUnix);
  const to = Number(req.toUnix);
  const scoped = entries.filter((e) => req.accountIds.length === 0 || req.accountIds.includes(e.accountId));
  const before = scoped.filter((e) => Number(e.occurredAt) < from);
  const inside = scoped.filter((e) => Number(e.occurredAt) >= from && Number(e.occurredAt) < to);

  // Every period in the range, in order.
  const keys: string[] = [];
  const cursor = new Date(from * 1000);
  cursor.setHours(0, 0, 0, 0);
  if (monthly) cursor.setDate(1);
  while (cursor.getTime() / 1000 < to) {
    const k = periodKey(cursor.getTime() / 1000, monthly);
    if (!keys.includes(k)) keys.push(k);
    if (monthly) cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
  }

  let running = before.reduce((n, e) => n + e.amount, 0n);
  const opening = running;
  const total = create(FinanceReportRowSchema, { period: "", openingBalance: opening });
  const rows = keys.map((k) => {
    const row = create(FinanceReportRowSchema, { period: k, openingBalance: running });
    for (const e of inside) {
      if (periodKey(Number(e.occurredAt), monthly) !== k) continue;
      const field = KIND_FIELD[e.kind];
      if (field) {
        row[field] += e.amount;
        total[field] += e.amount;
      }
      row.change += e.amount;
    }
    running += row.change;
    row.closingBalance = running;
    return row;
  });
  total.change = running - opening;
  total.closingBalance = running;

  const ids = Array.from(new Set(scoped.filter((e) => Number(e.occurredAt) < to).map((e) => e.accountId)));
  const accounts = ids
    .map((id) => {
      const open = before.filter((e) => e.accountId === id).reduce((n, e) => n + e.amount, 0n);
      const change = inside.filter((e) => e.accountId === id).reduce((n, e) => n + e.amount, 0n);
      return create(FinanceReportAccountRowSchema, { accountId: id, openingBalance: open, change, closingBalance: open + change });
    })
    .sort((a, b) => a.accountId.localeCompare(b.accountId));

  return { rows, total, accounts };
}
