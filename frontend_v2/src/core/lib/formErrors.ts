import { ConnectError } from "@connectrpc/connect";
import { SERVER_ERRORS } from "@serverErrorCatalog";

import i18n from "./i18n";
import { describeError } from "./errors";
import { formatTypedError, typedErrors } from "./typedErrors";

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
  // A typed error (docs/errors.md) names its field itself (InvalidFieldErr /
  // TakenErr `field`, in the catalog's lowerCamel form); a service's own case
  // without one keeps the catalog's field for its token.
  const typed = typedErrors(err)[0];
  if (typed) return { field: typed.field ?? SERVER_ERRORS[token]?.field, message: formatTypedError(typed) };
  const entry = token ? SERVER_ERRORS[token] : undefined;
  if (entry) return { field: entry.field, message: i18n.t(entry.i18nKey) };
  return { message: describeError(err) };
}

// tokenOf returns the stable server token of a failure ("category.has_products"),
// or "" — for a page that reacts to one refusal specifically.
export function tokenOf(err: unknown): string {
  return err instanceof ConnectError ? err.rawMessage.trim() : "";
}
