import type { TFunction } from "i18next";

import { maskNumber, typeOf } from "./ledger";
import { EntryKind, type MoneyAccount, type MoneyTxn } from "./model";
import { daysFrom, todayYmd, ymdOfUnix } from "./time";

// How the money pages word accounts and movements ("Keterangan"), in the
// user's language. Pure functions over the screens' rows, unit-tested.

const K = "v2.cashBank.";

export interface Wording {
  // main is the movement's description; sub the small line under it (the
  // note, the other account).
  main: string;
  sub?: string;
}

export type TxnLike = Pick<MoneyTxn, "kind" | "amount" | "note" | "saleNo" | "poNo" | "otherAccountName"> &
  Partial<Pick<MoneyTxn, "categoryName" | "counterparty" | "reversalOfId" | "returnNo" | "supplierName">>;

// kindKey names a movement in the texts (kind.sale, kind.transferOut...). A
// transfer and an owner's capital movement read by their sign: money in is
// "Pindahan masuk" / "Modal", money out "Pindah keluar" / "Prive".
export function kindKey(kind: EntryKind, amount: bigint): string {
  switch (kind) {
    case EntryKind.OPENING_BALANCE:
      return "opening";
    case EntryKind.SALE:
      return "sale";
    case EntryKind.SALE_REFUND:
      return "saleRefund";
    case EntryKind.RECEIVABLE:
      return "receivable";
    case EntryKind.SUPPLIER_PAYMENT:
      return "supplierPayment";
    case EntryKind.TRANSFER:
      return amount < 0n ? "transferOut" : "transferIn";
    case EntryKind.CAPITAL:
      return amount < 0n ? "drawing" : "capital";
    case EntryKind.ADJUSTMENT:
      return "adjustment";
    case EntryKind.INCOME:
      return "income";
    case EntryKind.EXPENSE:
      return "expense";
    case EntryKind.TRANSFER_FEE:
      return "transferFee";
    // A fixed asset bought is money out; the money from disposing of one
    // is money in (Aset tetap page).
    case EntryKind.FIXED_ASSET:
      return amount < 0n ? "assetBuy" : "assetSale";
    case EntryKind.TAX_PAYMENT:
      return "taxPayment";
    case EntryKind.SUPPLIER_REFUND:
      return "supplierRefund";
    default:
      return "other";
  }
}

// kindWord is a kind as one short word ("Penjualan", "Bayar pemasok").
export const kindWord = (kind: EntryKind, amount: bigint, t: TFunction) => t(`${K}kind.${kindKey(kind, amount)}`);

const joined = (...parts: (string | undefined)[]) => parts.map((p) => p?.trim()).filter(Boolean).join(" · ") || undefined;

// describe words one movement. The sale or PO number and an income or
// expense's category come from the entry itself, the other side of a
// transfer from ResolveAccounts. A cancellation (Batalkan transaksi) reads
// "Pembatalan <what it undoes>", with its reason under it.
export function describe(x: TxnLike, t: TFunction): Wording {
  const note = x.note.trim();
  if (x.reversalOfId) {
    // The undone row had the opposite sign and its own note.
    const undone = describe({ ...x, amount: -x.amount, note: "", reversalOfId: "" }, t);
    return { main: t(`${K}tx.reversal`, { what: undone.main }), sub: joined(note) };
  }
  const withNo = (word: string, no: string) => [word, no].filter(Boolean).join(" ");
  switch (x.kind) {
    case EntryKind.OPENING_BALANCE:
      return { main: t(`${K}tx.opening`), sub: joined(note) };
    case EntryKind.SALE:
      return { main: withNo(t(`${K}tx.sale`), x.saleNo), sub: joined(note) };
    case EntryKind.SALE_REFUND:
      return { main: withNo(t(`${K}tx.saleRefund`), x.saleNo), sub: joined(note) };
    case EntryKind.RECEIVABLE:
      return { main: withNo(t(`${K}tx.receivable`), x.saleNo), sub: joined(note) };
    case EntryKind.SUPPLIER_PAYMENT:
      return { main: withNo(t(`${K}tx.supplierPayment`), x.poNo), sub: joined(note) };
    case EntryKind.TRANSFER:
      return {
        main: t(x.amount < 0n ? `${K}tx.transferOut` : `${K}tx.transferIn`, { name: x.otherAccountName || "—" }),
        sub: joined(note),
      };
    case EntryKind.TRANSFER_FEE:
      return { main: t(`${K}tx.transferFee`), sub: joined(note) };
    case EntryKind.CAPITAL: {
      const what = t(x.amount < 0n ? `${K}cat.ownerDrawing` : `${K}cat.ownerCapital`);
      return note ? { main: note, sub: what } : { main: what };
    }
    case EntryKind.INCOME:
    case EntryKind.EXPENSE: {
      const what = x.categoryName?.trim() || kindWord(x.kind, x.amount, t);
      return note ? { main: note, sub: joined(what, x.counterparty) } : { main: what, sub: joined(x.counterparty) };
    }
    case EntryKind.ADJUSTMENT:
      return { main: t(`${K}tx.adjustment`), sub: joined(note) };
    case EntryKind.FIXED_ASSET:
      return { main: t(x.amount < 0n ? `${K}tx.assetBuy` : `${K}tx.assetSale`), sub: joined(note) };
    case EntryKind.TAX_PAYMENT:
      return { main: t(`${K}tx.taxPayment`), sub: joined(note) };
    // Money a supplier paid back (card RF1): Uang kembali on a return names
    // the return, Cairkan saldo says it was the supplier credit.
    case EntryKind.SUPPLIER_REFUND:
      return x.returnNo
        ? { main: withNo(t(`${K}tx.supplierRefund`), x.returnNo), sub: joined(x.supplierName, note) }
        : { main: t(`${K}tx.supplierCashOut`), sub: joined(x.supplierName, note) };
    default:
      return { main: note || kindWord(x.kind, x.amount, t) };
  }
}

// fullText is the whole description on one line (what "Copy" copies).
export const fullText = (w: Wording) => joined(w.main, w.sub) ?? "";

// agoText says when: today, yesterday, "3 days ago".
export function agoText(days: number, t: TFunction): string {
  if (days <= 0) return t(`${K}ago.today`);
  if (days === 1) return t(`${K}ago.yesterday`);
  return t(`${K}ago.days`, { count: days });
}

export type AccountLine = Pick<MoneyAccount, "type" | "accountNumber" | "holder" | "usedForCash" | "usedForNonCash" | "lastActivityAt" | "lastActivityKind" | "lastActivityAmount">;

// subLine is the small line under an account's name: the masked number, the
// holder, and which sales post into it; the type when there is none of these.
export function subLine(a: AccountLine, t: TFunction): string {
  const use = a.usedForCash ? t(`${K}use.cashSales`) : a.usedForNonCash ? t(`${K}use.nonCashSales`) : "";
  const number = a.accountNumber ? maskNumber(a.accountNumber) : "";
  const holder = a.holder ? t(`${K}holder`, { holder: a.holder }) : "";
  return joined(number, holder, use) ?? t(`${K}type.${typeOf(a.type)}`);
}

// lastLine is the list's "Terakhir" column: the newest movement's kind and
// when.
export function lastLine(a: AccountLine, t: TFunction, now: Date = new Date()): string {
  const day = ymdOfUnix(a.lastActivityAt);
  if (!day) return t(`${K}last.none`);
  return t(`${K}last.earlier`, { what: kindWord(a.lastActivityKind, a.lastActivityAmount, t), when: agoText(daysFrom(day, todayYmd(now)), t) });
}
