import { formatMoney, type Lang } from "@wargasipil/san-ui-kit";

import type { Words } from "../words";

// How the Analitik page writes its numbers: whole money ("Rp 8.256.000"),
// short money for phones and the chart's axis ("Rp 8,26 jt", "936 rb"),
// percentages and counts.

export type { Words };

export const number = (n: number, lang: Lang) => n.toLocaleString(lang === "id" ? "id-ID" : "en-US");
export const money = (n: number, lang: Lang) => formatMoney(n, lang);
export const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;

// compact is a number in thousands or millions with three digits at most:
// "59,4 jt", "8,26 jt", "936 rb", "0".
export function compact({ t, lang }: Words, n: number): string {
  const abs = Math.abs(n);
  const [scale, key] = abs >= 1e6 ? [1e6, "ana.million"] : abs >= 1e3 ? [1e3, "ana.thousand"] : [1, ""];
  if (!key) return number(n, lang);
  const v = n / scale;
  const digits = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  const text = Number(v.toFixed(digits)).toLocaleString(lang === "id" ? "id-ID" : "en-US", { maximumFractionDigits: digits });
  return t(key, { n: text });
}

// shortMoney is compact with "Rp": "Rp 8,26 jt".
export const shortMoney = (w: Words, n: number) => `Rp ${compact(w, n)}`;
