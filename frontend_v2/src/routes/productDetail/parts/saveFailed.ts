import { notify } from "@wargasipil/san-ui-kit";

import { errorCode } from "../../../lib/errors";
import { serverFieldError } from "../../../lib/formErrors";
import i18n from "../../../lib/i18n";

export type FieldErrors = Record<string, string>;

// saveFailed handles a refused save inside a FormDialog: a refusal the server
// pins on a field (catalog field names, mapped by `fields` onto this form's
// inputs) shows under that field; anything else is the failed-save toast.
// Returns false, so the dialog stays open either way.
export function saveFailed(
  err: unknown,
  setErrors: (e: FieldErrors) => void,
  fields: Record<string, string> = {},
): false {
  const { field, message } = serverFieldError(err);
  const input = field ? fields[field] : undefined;
  if (input) {
    setErrors({ [input]: message });
  } else {
    notify.failed({ title: i18n.t("v2.saveFailed"), description: message, code: errorCode(err), error: err });
  }
  return false;
}
