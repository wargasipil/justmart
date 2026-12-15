import { formatMoney, type Lang } from "@wargasipil/san-ui-kit";

// How the cashier words its data. Texts live in texts.{id,en}.json under
// v2.pos.*.

export const K = "v2.pos.";

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

// cap: "strip" -> "Strip" for a unit at the start of a line.
export const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
