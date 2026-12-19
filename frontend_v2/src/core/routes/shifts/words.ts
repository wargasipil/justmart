import { formatMoney, type Lang } from "@wargasipil/san-ui-kit";

// How the shift screens word their data. Texts live in texts.{id,en}.json
// under v2.shifts.*.

export const K = "v2.shifts.";

export const money = (v: bigint | number, lang: Lang) => formatMoney(Number(v), lang);

// signed: "−Rp 19.500" for a negative amount (the mockup's minus sign).
export const signed = (v: bigint | number, lang: Lang) => (Number(v) < 0 ? `−${money(-Number(v), lang)}` : money(v, lang));

const loc = (lang: Lang) => (lang === "en" ? "en-GB" : "id-ID");

export const clock = (sec: bigint | number, lang: Lang) =>
  new Date(Number(sec) * 1000).toLocaleTimeString(loc(lang), { hour: "2-digit", minute: "2-digit" }).replace(".", ":");

// day: "Sen 16 Des" / "Mon 16 Dec".
export const day = (sec: bigint | number, lang: Lang) =>
  new Date(Number(sec) * 1000).toLocaleDateString(loc(lang), { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
