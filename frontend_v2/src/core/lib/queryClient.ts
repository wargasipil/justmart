import { MutationCache, QueryCache, QueryClient, type Query } from "@tanstack/react-query";
import { notify } from "@wargasipil/san-ui-kit";

import { describeError, errorCode, missingKind } from "./errors";
import i18n from "./i18n";

// Proto int64 fields arrive as BigInt and land in query keys; the default
// JSON hash cannot serialize them.
export function hashWithBigInt(queryKey: readonly unknown[]): string {
  return JSON.stringify(queryKey, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
}

// Kit loading rule 6: a failed load is an error toast with "Coba lagi" and the
// code + time; the content area stays empty. Load-error toasts stay until the
// user retries or closes them. A query that handles its own failure opts out
// with meta.silentError.
function onQueryError(err: unknown, query: Query<unknown, unknown, unknown, readonly unknown[]>) {
  if (query.meta?.silentError) return;
  // Not there / not yours: the page shows it (QueryArea), a retry cannot help.
  if (missingKind(err)) return;
  notify.loadError({
    title: i18n.t("v2.loadFailed"),
    description: describeError(err),
    code: errorCode(err),
    error: err,
    retryLabel: i18n.t("errors.tryAgain"),
    onRetry: () => void query.fetch(),
  });
}

// A failed save is a toast too (it auto-hides), after the form unlocks. Forms
// that show the failure on a field set meta.silentError.
function onMutationError(err: unknown, meta: { silentError?: boolean } | undefined) {
  if (meta?.silentError) return;
  notify.failed({ title: i18n.t("v2.saveFailed"), description: describeError(err), code: errorCode(err), error: err });
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // One automatic retry hides a blip; a real outage shows the toast. A
        // record that is not there or not the caller's is not retried.
        retry: (count, err) => count < 1 && !missingKind(err),
        queryKeyHashFn: hashWithBigInt,
      },
      mutations: { retry: 0 },
    },
    queryCache: new QueryCache({ onError: onQueryError }),
    mutationCache: new MutationCache({ onError: (err, _v, _c, m) => onMutationError(err, m.meta) }),
  });
}

declare module "@tanstack/react-query" {
  interface Register {
    queryMeta: { silentError?: boolean };
    mutationMeta: { silentError?: boolean };
  }
}
