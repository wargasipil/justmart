import { notify } from "@wargasipil/san-ui-kit";
import type { TFunction } from "i18next";

import { errorCode } from "../../lib/errors";
import { serverFieldError } from "../../lib/formErrors";
import { K } from "./format";
import type { FieldError } from "./forms";

// How the money dialogs show answers. A client check's FieldError becomes its
// sentence; a refusal from the server lands on the field the shared token
// catalog names (mapped onto the dialog's own fields), or, with no field
// there, becomes the failed-save toast.

export const errorText = (e: FieldError | undefined, t: TFunction) => (e ? t(`${K}err.${e.key}`, e.vars ?? {}) : undefined);

// translate turns a form's FieldErrors into sentences.
export function translate<F extends string>(errors: Partial<Record<F, FieldError>>, t: TFunction): Partial<Record<F, string>> {
  const out: Partial<Record<F, string>> = {};
  for (const [f, e] of Object.entries(errors) as [F, FieldError | undefined][]) if (e) out[f] = errorText(e, t);
  return out;
}

// showServerError puts a refusal on its field (catalog field -> dialog
// field) and returns true, or raises the toast and returns false.
export function showServerError<F extends string>(
  err: unknown,
  fields: Partial<Record<string, F>>,
  setError: (field: F, message: string) => void,
  t: TFunction,
): boolean {
  const fe = serverFieldError(err);
  const target = fe.field ? fields[fe.field] : undefined;
  if (target) {
    setError(target, fe.message);
    return true;
  }
  notify.failed({ title: t("v2.saveFailed"), description: fe.message, code: errorCode(err), error: err });
  return false;
}
