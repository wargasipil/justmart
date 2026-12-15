import {
  periodLabel,
  periodOf,
  previousPeriod,
  type PeriodKind,
  type StatementColumn,
  type StatementPeriod,
  todayOf,
  type Ymd,
} from "@wargasipil/san-ui-kit";
import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router";

import { useLang } from "../suppliers/format";
import { hasChoice, readChoice, writeChoice } from "./period";

// The period every statement page shows lives in the URL
// (?kind=month&date=2026-12-01, &compare=0 when off), so a link or a reload
// keeps it. The menu's links carry no period, so the last one viewed is also
// kept for the browser tab (sessionStorage): going from Neraca to Laba rugi
// in the menu keeps the same period. Default: this month, compare on.
const LAST_KEY = "justmart_reports_period";

function lastViewed(): URLSearchParams {
  try {
    return new URLSearchParams(sessionStorage.getItem(LAST_KEY) ?? "");
  } catch {
    return new URLSearchParams();
  }
}

export interface StatementPeriodState {
  kind: PeriodKind;
  day: Ymd;
  today: Ymd;
  compare: boolean;
  period: StatementPeriod;
  previous: StatementPeriod;
  // periods: this period, then the previous one when compare is on.
  periods: StatementPeriod[];
  // columns: the statement's column headings for `periods`.
  columns: StatementColumn[];
  setKind(kind: PeriodKind): void;
  setDay(day: Ymd): void;
  setCompare(compare: boolean): void;
}

// asOf: the balance sheet's columns are named by their last day.
export function useStatementPeriod(asOf: boolean): StatementPeriodState {
  const [params, setParams] = useSearchParams();
  const lang = useLang();
  const today = todayOf();
  const source = hasChoice(params) ? params : lastViewed();
  const choice = readChoice(source, today);
  const query = writeChoice(choice).toString();

  useEffect(() => {
    try {
      sessionStorage.setItem(LAST_KEY, query);
    } catch {
      // private mode: the period is only in the URL
    }
    if (params.toString() !== query) setParams(new URLSearchParams(query), { replace: true });
  }, [query]);

  const set = (patch: Partial<typeof choice>) => setParams(writeChoice({ ...choice, ...patch }), { replace: true });

  return useMemo(() => {
    const period = periodOf(choice.kind, choice.day);
    const previous = previousPeriod(period);
    const periods = choice.compare ? [period, previous] : [period];
    return {
      ...choice,
      today,
      period,
      previous,
      periods,
      columns: periods.map((p, i) => ({ id: i === 0 ? "now" : "before", label: periodLabel(p, lang, asOf) })),
      setKind: (kind: PeriodKind) => set({ kind }),
      setDay: (day: Ymd) => set({ day }),
      setCompare: (compare: boolean) => set({ compare }),
    };
    // query names the choice; today only changes the day after midnight
  }, [query, lang, asOf]);
}
