import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";

import {
  defaultReportParams,
  forgetReport,
  isDefaultReport,
  openingParams,
  rememberReport,
  rememberedKey,
} from "../../lib/analytics/remembered";
import { type ReportState, formatReportState, parseReportState } from "../../lib/analytics/url";
import { useAuth } from "../../lib/auth";

/**
 * THE REPORT IS ITS URL (CLAUDE.md "Analytics revamp"). A link carrying a report opens exactly it; the menu's bare
 * `/analytics` opens this user's remembered report on this device, else the default — read in the same render (so the
 * default never flashes first) and written into the address bar, so a new tab or a sent link carries it.
 *
 * `commit` writes a change into the link and REMEMBERS it; a page turn passes `remember: false` (the page is never
 * remembered). `reset` forgets the remembered report and opens the default.
 *
 * BUILD A CHANGE ON `current()`, NEVER ON THE RENDERED `state`. A navigation renders in a transition
 * (v7_startTransition), so for a few hundred ms after a commit the screen — and every handler it bound — still shows
 * the report before it; a second change built on that `state` writes the whole old report back over the first (pick
 * "Last 7 days", click a column at once: the range snapped back to 30 days). `current()` is the last report this hook
 * wrote that the page has not rendered yet, else the one on screen.
 */
export function useReportState() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const memoKey = user ? rememberedKey(user.id) : undefined;

  const raw = params.toString();
  const opening = memoKey ? openingParams(new URLSearchParams(raw), memoKey)?.toString() : undefined;
  const reportText = opening ?? raw;

  // The links written and not yet rendered, oldest first. A render drops every entry up to the link it shows; a link
  // this hook never wrote (the menu, Back) clears them all, because the page has moved on without them.
  const pending = useRef<string[]>([]);
  useEffect(() => {
    const at = pending.current.indexOf(raw);
    pending.current = at >= 0 ? pending.current.slice(at + 1) : [];
  }, [raw]);

  const write = useCallback(
    (next: URLSearchParams) => {
      pending.current.push(next.toString());
      setParams(next, { replace: true });
    },
    [setParams],
  );

  useEffect(() => {
    if (opening !== undefined) write(new URLSearchParams(opening));
  }, [opening, write]);

  // Parsed once per link: a quick range ("30d") resolves against now, and re-resolving on every render would hand
  // every consumer a new range object for the same report.
  const state = useMemo(() => parseReportState(new URLSearchParams(reportText)), [reportText]);

  const current = useCallback((): ReportState => {
    const last = pending.current[pending.current.length - 1];
    return last !== undefined ? parseReportState(new URLSearchParams(last)) : state;
  }, [state]);

  const commit = useCallback(
    (next: ReportState, opts: { remember?: boolean } = {}) => {
      write(formatReportState(next));
      if (memoKey && opts.remember !== false) rememberReport(memoKey, next);
    },
    [memoKey, write],
  );

  const reset = useCallback(() => {
    if (memoKey) forgetReport(memoKey);
    write(defaultReportParams());
  }, [memoKey, write]);

  return { state, current, commit, reset, isDefault: isDefaultReport(state) };
}
