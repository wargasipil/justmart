import { AccountType as WireType } from "@gen/finance_iface/v1/finance_pb";

// What the money pages know about an account's type, and how they show its
// number. Pure functions, unit-tested.

export type AccountType = "cash" | "bank" | "wallet";

// The order of the list's groups and the totals bar.
export const accountTypes: readonly AccountType[] = ["cash", "bank", "wallet"];

export function typeOf(t: WireType): AccountType {
  if (t === WireType.BANK) return "bank";
  if (t === WireType.EWALLET) return "wallet";
  return "cash";
}

export const wireType: Record<AccountType, WireType> = {
  cash: WireType.CASH,
  bank: WireType.BANK,
  wallet: WireType.EWALLET,
};

// maskNumber shows only the last four digits: "0123 4567 7890" -> "•••• 7890".
// A number with four digits or fewer is shown as it is.
export function maskNumber(number: string): string {
  const digits = number.replace(/\D/g, "");
  if (digits.length <= 4) return number.trim();
  return `•••• ${digits.slice(-4)}`;
}

// checkTabOf is the account's check tab: count the cash, or reconcile a bank
// or wallet balance with its statement.
export const checkTabOf = (type: AccountType) => (type === "cash" ? "count" : "reconcile");
