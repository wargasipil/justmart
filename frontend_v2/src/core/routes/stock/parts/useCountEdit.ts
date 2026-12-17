import { useCallback, useMemo, useRef, useState } from "react";

import type { StocktakeLine } from "@gen/stocktake_iface/v1/stocktake_pb";

import { readCount } from "../model/count";
import { useRecordCount } from "../mutations";
import type { CountEdit } from "./CountInput";

// useCountEdit keeps the numbers typed on the sheet until they are saved
// (RecordCount on blur, Enter or the next scan), and the lines as they look
// with them, so the difference, the chips and the progress move as the
// user types. Clearing a field puts the saved number back (a count cannot
// be un-counted).
export function useCountEdit(sessionId: string, lines: readonly StocktakeLine[]) {
  const record = useRecordCount(sessionId);
  const save = record.mutateAsync;
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set());
  const ref = useRef(drafts);
  ref.current = drafts;
  const byId = useMemo(() => new Map(lines.map((l) => [l.id, l])), [lines]);

  const drop = useCallback((id: string) => {
    setDrafts((d) => {
      if (!d.has(id)) return d;
      const next = new Map(d);
      next.delete(id);
      return next;
    });
  }, []);

  const commit = useCallback(
    (id: string) => {
      const text = ref.current.get(id);
      if (text === undefined) return;
      const line = byId.get(id);
      const n = readCount(text);
      if (!line || n === null || (line.counted && line.countedQty === n)) {
        drop(id);
        return;
      }
      // mutateAsync, not mutate: mutate's own callbacks only run for the
      // latest call, and several lines can be saving at once.
      void save({ lineId: id, countedQty: n })
        .catch(() => undefined)
        .finally(() => drop(id));
    },
    [byId, drop, save],
  );

  const edit: CountEdit = useMemo(
    () => ({
      draft: (id) => drafts.get(id),
      onType: (id, text) => {
        setDrafts((d) => new Map(d).set(id, text));
        setTouched((s) => (s.has(id) ? s : new Set(s).add(id)));
      },
      onCommit: commit,
    }),
    [drafts, commit],
  );

  // view: the lines with the typed numbers in them.
  const view = useMemo(
    () =>
      lines.map((l) => {
        const text = drafts.get(l.id);
        if (text === undefined) return l;
        const n = readCount(text);
        return n === null ? l : { ...l, counted: true, countedQty: n, variance: n - l.expectedQty };
      }),
    [lines, drafts],
  );

  const flush = () => {
    for (const id of ref.current.keys()) commit(id);
  };

  return { edit, view, touched, flush, saving: record.isPending };
}
