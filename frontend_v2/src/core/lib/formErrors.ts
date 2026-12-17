import { ConnectError } from "@connectrpc/connect";
import { SERVER_ERRORS } from "@serverErrorCatalog";

import i18n from "./i18n";
import { describeError } from "./errors";

// serverFieldError reads a failed save the way a form needs it: which field
// the server blamed (from the shared token catalog the old frontend uses too)
// and the translated sentence to show there. `field` is the catalog's field
// name (the old frontend's form field names: "name", "code", "sku", "parent",
// "categoryId", ...); a page maps it onto its own inputs. No field = show the
// message as a toast or a form alert instead.
export interface ServerFieldError {
  field?: string;
  message: string;
}

export function serverFieldError(err: unknown): ServerFieldError {
  const token = err instanceof ConnectError ? err.rawMessage.trim() : "";
  const entry = token ? SERVER_ERRORS[token] : undefined;
  if (entry) return { field: entry.field, message: i18n.t(entry.i18nKey) };
  return { message: describeError(err) };
}

// tokenOf returns the stable server token of a failure ("category.has_products"),
// or "" — for a page that reacts to one refusal specifically.
export function tokenOf(err: unknown): string {
  return err instanceof ConnectError ? err.rawMessage.trim() : "";
}
