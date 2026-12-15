import { ConnectError } from "@connectrpc/connect";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";

import i18n from "./i18n";
import { SERVER_ERRORS } from "./serverErrorCatalog";

// The catalog itself lives in ./serverErrorCatalog (pure data, also read by
// frontend_v2). Re-exported so existing imports keep working.
export { SERVER_ERRORS };

// A token-shaped message: all-lowercase dotted segments, no spaces. Real
// free-text backend prose (sentence-case, spaces) never matches this.
const TOKEN_SHAPE = /^[a-z_]+(\.[a-z_]+)+$/;

// connectMessage returns the bare server message of a Connect error — the
// stable token when the backend used TokenError — or null for anything else.
// Exported for callers that branch on a token (POS dead-draft recovery).
export function connectMessage(err: unknown): string | null {
  if (!(err instanceof ConnectError)) return null;
  // ConnectError.message is prefixed with "[code] "; rawMessage is the bare text.
  return err.rawMessage ?? err.message;
}

// translateServerError returns a user-facing string for a backend error:
//   known token            -> its translated message
//   unknown token-shaped    -> generic ("Something went wrong") — never leak it
//   free-text / non-Connect -> null (caller falls back to err.message as-is)
export function translateServerError(err: unknown): string | null {
  const msg = connectMessage(err);
  if (msg == null) return null;
  const entry = SERVER_ERRORS[msg];
  if (entry) return i18n.t(entry.i18nKey);
  if (TOKEN_SHAPE.test(msg)) return i18n.t("errors.generic");
  return null;
}

// applyServerError attaches a known field-bearing token to its form field and
// returns true (the caller should then suppress the toast). Returns false when
// the error is not a known field token (caller falls back to a toast).
export function applyServerError<T extends FieldValues>(
  err: unknown,
  form: UseFormReturn<T>,
): boolean {
  const msg = connectMessage(err);
  if (msg == null) return false;
  const entry = SERVER_ERRORS[msg];
  if (entry?.field) {
    form.setError(entry.field as Path<T>, { message: i18n.t(entry.i18nKey) });
    return true;
  }
  return false;
}
