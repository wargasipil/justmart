import { AccountType, EntryKind } from "../gen/finance_iface/v1/finance_pb";
import { formatDateOnly } from "./dateRange";
import { formatDate, formatMoney } from "./format";
import i18n from "./i18n";

// Pure Keuangan helpers shared by the finance pages, the PO payment dialog and
// the warehouse takings card: enum → i18n keys, signed-money display, and the
// "which day did the money move" conversion every write form needs.

/** The types an account can be created as (UNSPECIFIED is never offered). */
export const ACCOUNT_TYPES = [AccountType.CASH, AccountType.BANK, AccountType.EWALLET] as const;

/** i18n suffix under `finance.types.*`. */
export function accountTypeKey(type: AccountType): string {
  switch (type) {
    case AccountType.CASH:
      return "cash";
    case AccountType.BANK:
      return "bank";
    case AccountType.EWALLET:
      return "ewallet";
    default:
      return "unknown";
  }
}

/** Statement kinds in the order the kind filter lists them. */
export const ENTRY_KINDS = [
  EntryKind.SALE,
  EntryKind.RECEIVABLE,
  EntryKind.SALE_REFUND,
  EntryKind.SUPPLIER_PAYMENT,
  EntryKind.INCOME,
  EntryKind.EXPENSE,
  EntryKind.TRANSFER,
  EntryKind.TRANSFER_FEE,
  EntryKind.CAPITAL,
  EntryKind.ADJUSTMENT,
  EntryKind.OPENING_BALANCE,
  EntryKind.FIXED_ASSET,
  EntryKind.TAX_PAYMENT,
] as const;

/** i18n suffix under `finance.kinds.*`. */
export function entryKindKey(kind: EntryKind): string {
  switch (kind) {
    case EntryKind.OPENING_BALANCE:
      return "openingBalance";
    case EntryKind.TRANSFER:
      return "transfer";
    case EntryKind.CAPITAL:
      return "capital";
    case EntryKind.ADJUSTMENT:
      return "adjustment";
    case EntryKind.SALE:
      return "sale";
    case EntryKind.SALE_REFUND:
      return "saleRefund";
    case EntryKind.SUPPLIER_PAYMENT:
      return "supplierPayment";
    case EntryKind.INCOME:
      return "income";
    case EntryKind.EXPENSE:
      return "expense";
    case EntryKind.TRANSFER_FEE:
      return "transferFee";
    case EntryKind.RECEIVABLE:
      return "receivable";
    case EntryKind.FIXED_ASSET:
      return "fixedAsset";
    case EntryKind.TAX_PAYMENT:
      return "taxPayment";
    default:
      return "unknown";
  }
}

/**
 * Colour for a balance: red below zero, otherwise the normal text colour.
 * A balance MAY be negative (a payment posted to an account that held less),
 * and that is exactly the figure the owner has to notice.
 */
export function balanceColor(amount: bigint | number): string | undefined {
  return BigInt(amount) < 0n ? "fg.error" : undefined;
}

/** Colour for a movement: + green, − red, zero muted. */
export function movementColor(amount: bigint | number): string {
  const n = BigInt(amount);
  if (n > 0n) return "fg.success";
  if (n < 0n) return "fg.error";
  return "fg.muted";
}

/** A movement with its sign spelled out: "+Rp 10.000" / "−Rp 10.000" / "Rp 0". */
export function formatSignedMoney(amount: bigint | number): string {
  const n = BigInt(amount);
  if (n > 0n) return `+${formatMoney(n)}`;
  if (n < 0n) return `−${formatMoney(-n)}`;
  return formatMoney(0n);
}

/** Today as `YYYY-MM-DD` in local time — the default and the max of every "when" field. */
export function todayYmd(): string {
  return formatDateOnly(new Date());
}

/** True when a `YYYY-MM-DD` day is after today (local). "" is never in the future. */
export function isFutureYmd(ymd: string): boolean {
  return !!ymd && ymd > todayYmd();
}

/**
 * A form's day → the RPC's "when" (unix seconds). Empty or TODAY sends 0, which
 * every finance/purchasing write reads as "now" — so a payment made today keeps
 * its real time of day instead of being stamped at midnight. An earlier day is
 * that day's local midnight, which is where the report files it.
 */
export function ymdToUnix(ymd: string): bigint {
  if (!ymd || ymd >= todayYmd()) return 0n;
  const [y, m, d] = ymd.split("-").map(Number);
  return BigInt(Math.floor(new Date(y, m - 1, d).getTime() / 1000));
}

/**
 * A report period key → display: "2026-12-08" → "8 Des 2026", "2026-12" →
 * "Desember 2026" (locale-aware). Anything else is returned as-is.
 */
export function formatPeriod(period: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
  if (day) return formatDate(new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (month) {
    return new Intl.DateTimeFormat(i18n.language || "id", { month: "long", year: "numeric" }).format(
      new Date(Number(month[1]), Number(month[2]) - 1, 1),
    );
  }
  return period;
}
