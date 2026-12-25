// Profil saya's logic: the avatar's initials and the new password's checks.
// Plain functions, tested in Node. (The session's warehouse: lib/warehouse.)
import { passwordLongEnough, passwordMixed } from "../../lib/password";

// initials are the first letters of the first two words ("RK").
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

export type PasswordRule = "length" | "mix" | "differs";

// passwordRules are the new password's checks (kit profile example): the one
// password rule (lib/password, the server's) and not the current password.
export function passwordRules(current: string, next: string): Record<PasswordRule, boolean> {
  return {
    length: passwordLongEnough(next),
    mix: passwordMixed(next),
    differs: next !== "" && next !== current,
  };
}

export type PasswordField = "current" | "next" | "repeat";

// checkPassword gives the Ganti kata sandi form's errors by field, as text
// keys: the current one is required, the new one must pass every rule, and
// the repeat must match it.
export function checkPassword(current: string, next: string, repeat: string): Partial<Record<PasswordField, string>> {
  const out: Partial<Record<PasswordField, string>> = {};
  if (current === "") out.current = "pw.err.current";
  if (!Object.values(passwordRules(current, next)).every(Boolean)) out.next = "pw.err.rules";
  if (repeat !== next) out.repeat = "pw.err.repeat";
  return out;
}
