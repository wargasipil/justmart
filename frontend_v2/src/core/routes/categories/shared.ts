import { useEffect, useState } from "react";
import { type Lang, todayOf, type Ymd } from "@wargasipil/san-ui-kit";

import { describeError } from "../../lib/errors";

// Small helpers of the category screens (the manufacturers screen carries the
// same ones; candidates for a shared place).

// useDebounced: the search box's text, settled for 250 ms before it drives a
// server request.
export function useDebounced(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const h = setTimeout(() => setSettled(value.trim()), ms);
    return () => clearTimeout(h);
  }, [value, ms]);
  return settled;
}

// friendly turns a failed RPC into the Error the kit's confirm toast shows:
// the translated sentence (never a raw server token).
export function friendly(err: unknown): Error {
  // The source rides as `cause`: errorCode finds a hidden error's reference
  // there, so the toast shows that and the time, never a Connect code word.
  return new Error(describeError(err), { cause: err });
}

export function countText(n: number | bigint, lang: Lang): string {
  return Number(n).toLocaleString(lang === "id" ? "id-ID" : "en-US");
}

// ymdOfUnix: a created_at (unix seconds) as the kit's calendar day.
export function ymdOfUnix(sec: bigint | number): Ymd | null {
  const n = Number(sec);
  return n > 0 ? todayOf(new Date(n * 1000)) : null;
}
