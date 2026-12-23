import { Code, ConnectError } from "@connectrpc/connect";

import i18n from "./i18n";
import { formatTypedError, typedErrors } from "./typedErrors";

// A refusal's Connect message is a stable machine token ("product.sku_taken",
// kept beside the typed error detail for the old /lama screens, docs/errors.md).
// Shapes like that, and raw database messages, must never reach the user as text.
const TOKEN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const RAW_DB = /(constraint|violates|duplicate key|SQLSTATE|UNIQUE|FOREIGN KEY)/i;

// errorCode is what a failed toast shows before the time: a hidden server
// error's reference ("K7Q2ZP · 14:02", the code a shop owner reads out over the
// phone and support finds in the server log), else "" (just the time). Never a
// Connect code word, a status number, "HTTP 500" or "NETWORK_ERROR": a typed
// refusal already says what happened, and offline says so in its sentence.
// An Error made from another one (friendly(), new Error(msg, { cause })) is
// followed to the error it came from.
export function errorCode(err: unknown): string {
  let e: unknown = err;
  for (let depth = 0; e != null && depth < 5; depth++) {
    const ref = typedErrors(e).find((x) => x.reference)?.reference;
    if (ref) return ref;
    e = typeof e === "object" ? (e as { cause?: unknown }).cause : undefined;
  }
  return "";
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
