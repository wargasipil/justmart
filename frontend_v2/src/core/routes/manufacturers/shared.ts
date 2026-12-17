import { useEffect, useState } from "react";
import type { Lang, Ymd } from "@wargasipil/san-ui-kit";
import { todayOf } from "@wargasipil/san-ui-kit";

import { describeError, errorCode } from "../../lib/errors";

// Small helpers of the manufacturer screens (candidates for a shared place:
// the categories screen carries the same ones).

// useDebounced: the search box's text, settled for 250 ms (same delay as the
// old frontend) before it drives a server request.
export function useDebounced(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setSettled(value.trim()), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return settled;
}

// friendly turns a failed RPC into the Error the kit's confirm / bulk toasts
// show: the translated sentence (never a raw server token) and its code.
export function friendly(err: unknown): Error {
  return Object.assign(new Error(describeError(err)), { code: errorCode(err) });
}

export function countText(n: number | bigint, lang: Lang): string {
  return Number(n).toLocaleString(lang === "id" ? "id-ID" : "en-US");
}

// ymdOfUnix: a created_at (unix seconds) as the kit's calendar day.
export function ymdOfUnix(sec: bigint | number): Ymd | null {
  const n = Number(sec);
  return n > 0 ? todayOf(new Date(n * 1000)) : null;
}
