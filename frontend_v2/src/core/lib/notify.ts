import { notify as kitNotify, type NotifyFailedOptions } from "@wargasipil/san-ui-kit";

import { describeError, errorCode } from "./errors";

// The one place that decides what a failed toast says (card E6, San 2026-12-23
// "1a"). Its second line is the time, or a hidden server error's reference and
// the time ("K7Q2ZP · 14:02", the code a shop owner reads out over the phone);
// never a Connect code word, a status number, "HTTP 500" or "NETWORK_ERROR".
// Its sentence is describeError's, never the server's raw text.
//
// The kit's own patterns (ConfirmDialog, FormDialog, FormPage, SanForm,
// ImportDialog, JobDialog, the settings bar) call the kit's notify.failed with
// whatever a submit threw, so the rule is installed ON the kit's notify object:
// every failed / load-error toast in the app goes through failedOptions, whoever
// raises it. Import `notify` from here (src/core/lib/notify.test.ts fails on an
// import of notify straight from the kit), which also makes sure the rule is
// installed before the first toast.

// failedOptions fills a failed toast's code line and sentence. A caller's own
// `code` is ignored: errorCode alone decides it (a reference or nothing). A
// caller's own description (a translated field message) is kept.
export function failedOptions(o: NotifyFailedOptions): NotifyFailedOptions {
  const description = o.description ?? (o.error != null ? describeError(o.error) : undefined);
  return { ...o, code: errorCode(o.error), description };
}

type Failed = (o: NotifyFailedOptions) => string;
type Patched = typeof kitNotify & { __justmartFailedRule?: Failed };

const patched = kitNotify as Patched;
if (!patched.__justmartFailedRule) {
  const kitFailed: Failed = kitNotify.failed.bind(kitNotify);
  patched.__justmartFailedRule = kitFailed;
  kitNotify.failed = (o: NotifyFailedOptions) => kitFailed(failedOptions(o));
  // The kit's loadError calls its internal failed directly, so it is replaced too.
  kitNotify.loadError = (o: Omit<NotifyFailedOptions, "persist">) => kitFailed({ ...failedOptions(o), persist: true });
}

export const notify = kitNotify;
