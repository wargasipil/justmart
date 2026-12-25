// The /reset page's logic: the new password's checks, what a refusal from
// RedeemPasswordResetToken means, and the link the owner hands over.
// Plain functions, tested in Node.
import { passwordLongEnough, passwordMixed } from "../../lib/password";

export type ResetField = "token" | "next" | "repeat";
export type ResetRule = "length" | "mix";
export const RESET_RULES: readonly ResetRule[] = ["length", "mix"];

// resetRules are the new password's checks, the same as Profil saya's minus
// "not the current one" (the person does not know it): at least 8 characters
// (the server's rule) and letters and numbers.
export function resetRules(next: string): Record<ResetRule, boolean> {
  return {
    length: passwordLongEnough(next),
    mix: passwordMixed(next),
  };
}

// checkReset gives the form's errors by field, as text keys under
// v2.reset.err.*: a token is needed, the new password must pass every rule,
// and the repeat must match it.
export function checkReset(token: string, next: string, repeat: string): Partial<Record<ResetField, string>> {
  const out: Partial<Record<ResetField, string>> = {};
  if (token.trim() === "") out.token = "token";
  if (!Object.values(resetRules(next)).every(Boolean)) out.next = "rules";
  if (repeat !== next) out.repeat = "repeat";
  return out;
}

// A token the server refused: not known, already used, or past its 24 hours.
export type TokenProblem = "invalid" | "used" | "expired";

export interface ResetRefusal {
  field: ResetField;
  // problem is set for a refused token: the page says it in an alert above
  // the form, with what to do (ask the owner for a new one).
  problem?: TokenProblem;
  // key is the text under v2.reset.err.* for the field.
  key: string;
}

const REFUSALS: Record<string, ResetRefusal> = {
  "password_reset.token_required": { field: "token", key: "token" },
  "password_reset.password_too_short": { field: "next", key: "rules" },
  // The one password rule (card BF2): the server checks letters + numbers too.
  "password_reset.password_weak": { field: "next", key: "rules" },
  "password_reset.token_invalid": { field: "token", problem: "invalid", key: "invalid" },
  "password_reset.token_used": { field: "token", problem: "used", key: "used" },
  "password_reset.token_expired": { field: "token", problem: "expired", key: "expired" },
};

// resetRefusal reads the server's stable token (common.TokenError); any other
// failure (offline, a server error) is not the form's and returns undefined.
export function resetRefusal(serverToken: string): ResetRefusal | undefined {
  return REFUSALS[serverToken.trim()];
}

// tokenFromSearch is the token a link carries (/reset?token=...).
export function tokenFromSearch(search: string): string {
  return (new URLSearchParams(search).get("token") ?? "").trim();
}

// resetLink is the link the owner copies from "Buat token": it opens /reset
// with the token already filled in.
export function resetLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/reset?token=${encodeURIComponent(token)}`;
}
