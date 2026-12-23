import { Code, ConnectError } from "@connectrpc/connect";

import i18n from "./i18n";
import { formatTypedError, typedErrors } from "./typedErrors";

// A backend validation failure arrives as a stable machine token
// ("product.sku_taken", see common.TokenError on the Go side). Shapes like that,
// and raw database messages, must never reach the user as text.
const TOKEN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const RAW_DB = /(constraint|violates|duplicate key|SQLSTATE|UNIQUE|FOREIGN KEY)/i;

// errorCode is the short code a failed toast shows next to the time
// ("UNAVAILABLE · 14:02"), so a shop owner can read it out over the phone.
export function errorCode(err: unknown): string | undefined {
  if (err instanceof ConnectError) {
    return Code[err.code]?.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
  }
  return undefined;
}

// describeError is the one sentence a toast shows for a failure. A typed error
// (a Connect error detail, docs/errors.md) is formatted with its data in the
// user's language first; an older stable token with a translation under
// serverErrors.* uses that; a hidden server error reads "Terjadi kesalahan
// (kode A1B2C3)". A server's own words are never shown: anything else from the
// server becomes the generic message.
export function describeError(err: unknown): string {
  const typed = typedErrors(err)[0];
  if (typed) return formatTypedError(typed);
  const raw = err instanceof ConnectError ? err.rawMessage : err instanceof Error ? err.message : String(err ?? "");
  const message = raw.trim();
  if (TOKEN.test(message)) {
    const key = `serverErrors.${message.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}`;
    return i18n.exists(key) ? i18n.t(key) : i18n.t("errors.generic");
  }
  if (err instanceof ConnectError && err.code === Code.Unavailable) return i18n.t("v2.unreachable");
  // A record that is not there, or not the caller's to see, answers with an
  // English sentence ("purchase order not found", "can only view own sale"):
  // the user gets the shop's words for what happened instead.
  if (err instanceof ConnectError && err.code === Code.NotFound) return i18n.t("v2.errors.notFound");
  if (err instanceof ConnectError && err.code === Code.PermissionDenied) return i18n.t("v2.errors.permissionDenied");
  if (!message || RAW_DB.test(message)) return i18n.t("errors.generic");
  // Prose from the server (an older build, a proxy): never shown as is.
  if (err instanceof ConnectError) return i18n.t("errors.generic");
  return message;
}

// MissingKind tells a load that failed because the record is not there or not
// the caller's to see: the page shows that as its state (QueryArea), never as
// a "load failed, try again" toast, since trying again cannot help.
export type MissingKind = "notFound" | "noAccess";

export function missingKind(err: unknown): MissingKind | undefined {
  if (!(err instanceof ConnectError)) return undefined;
  if (err.code === Code.NotFound) return "notFound";
  if (err.code === Code.PermissionDenied) return "noAccess";
  return undefined;
}
