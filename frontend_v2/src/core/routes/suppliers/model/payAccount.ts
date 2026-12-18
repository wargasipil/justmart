// Where a supplier payment's money comes from (the Pay dialog's "Dari akun"),
// San's rule of 2026-12-15: once the shop keeps any active Kas & bank
// account, the payment names the account it leaves; only the owner may pick
// "Di luar akun" (paid with money in no account, e.g. personal money). That
// payment still settles the bill but moves no account balance. A shop with no
// account yet pays without one. The server enforces the same rule
// (purchasing.account_required). Pure.

import { OUTSIDE_ACCOUNT } from "../../cashBank/model";

export interface PayAccountRule {
  // required: an account (or, for the owner, "outside") must be chosen.
  required: boolean;
  // outside: "Di luar akun" is offered.
  outside: boolean;
}

export function payAccountRule(accountCount: number, owner: boolean): PayAccountRule {
  const any = accountCount > 0;
  return { required: any, outside: any && owner };
}

// accountIdOf is the PayPurchase account_id for the chosen value ("" =
// outside the accounts, or no account exists).
export const accountIdOf = (value: string | null): string => (!value || value === OUTSIDE_ACCOUNT ? "" : value);

// accountMissing reports whether the choice is not allowed to be saved.
export function accountMissing(rule: PayAccountRule, value: string | null): boolean {
  if (!rule.required) return false;
  if (!value) return true;
  return value === OUTSIDE_ACCOUNT && !rule.outside;
}
