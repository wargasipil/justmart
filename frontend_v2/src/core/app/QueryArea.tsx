import { useEffect, useRef, type ReactNode } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { LoadingArea, useLoadingState } from "@wargasipil/san-ui-kit";
import { notify } from "../lib/notify";
import { useTranslation } from "react-i18next";

import { describeError, errorCode, missingKind } from "../lib/errors";
import { MissingState } from "../routes/StatusPages";

export interface QueryAreaProps<T> {
  query: UseQueryResult<T>;
  // a skeleton shaped like the content (kit loading rule 1).
  skeleton: ReactNode;
  // true while a load the USER started runs on data already on screen
  // (refresh button, filter, page change with the same key): rule 2 sends it
  // back to the skeleton. Background refreshes leave it false and swap data in
  // place with no loader.
  refreshing?: boolean;
  // A query marked meta.silentError gets no toast from the query cache (the
  // shell's business-mode read must not toast on every page). A page that
  // shows such a query's data sets `report`, and QueryArea raises the load
  // error toast itself.
  report?: boolean;
  children(data: T): ReactNode;
}

// QueryArea renders one query by the kit's loading rules, so a page never
// writes its own spinner or error box:
//  1. first load: the skeleton, only after 0.3 s, shown at least 0.4 s, with a
//     "slow connection?" line after 10 s (useLoadingState + LoadingArea);
//  2. a refresh the user started: the skeleton again;
//  5. after 30 s it gives up and shows the load error;
//  6. a failed load: the error toast with "Coba lagi" (raised once by the
//     query cache, see lib/queryClient) and an EMPTY content area; a record
//     that is not there or not the caller's shows that state instead.
export function QueryArea<T>({ query, skeleton, refreshing = false, report = false, children }: QueryAreaProps<T>) {
  const { t } = useTranslation();
  const loading = query.isPending || refreshing;
  const view = useLoadingState(loading && !query.isError);

  useEffect(() => {
    if (!report || !query.isError || missingKind(query.error)) return;
    notify.loadError({
      title: t("v2.loadFailed"),
      description: describeError(query.error),
      code: errorCode(query.error),
      error: query.error,
      retryLabel: t("errors.tryAgain"),
      onRetry: () => void query.refetch(),
    });
    // once per failure: errorUpdatedAt changes with every new failure
  }, [report, query.isError, query.errorUpdatedAt]);

  // Rule 5: a load that runs past the timeout is reported like a failed one.
  const reported = useRef(false);
  useEffect(() => {
    if (!view.timedOut || reported.current) return;
    reported.current = true;
    notify.loadError({
      title: t("v2.loadFailed"),
      retryLabel: t("errors.tryAgain"),
      onRetry: () => {
        reported.current = false;
        void query.refetch();
      },
    });
  }, [view.timedOut, query, t]);

  // Not there / not the caller's: say so in the page, not as an empty area
  // under a "load failed" toast (the old frontend's blank page).
  const missing = query.isError ? missingKind(query.error) : undefined;
  if (missing) return <MissingState kind={missing} />;
  if (query.isError || view.timedOut) return null;
  if (loading) {
    return view.show ? <LoadingArea slow={view.slow}>{skeleton}</LoadingArea> : null;
  }
  return <>{children(query.data as T)}</>;
}
