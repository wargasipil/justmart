// Pengaturan ▸ Servis & pembayaran (card R3): the service charge rate, typed
// as a percentage ("5", "7,5"), stored as basis points; and the counter flow
// (Bayar dulu / Bayar nanti). No tax here (decision 3: no PB1/PBJT in v1).

export type Flow = "payFirst" | "payLater";

export interface CheckoutValues {
  rate: string; // what the owner typed, "" = 0
  flow: Flow;
}

// rateFromBp: basis points to the field's text ("5", "7,5", "" for none).
export function rateFromBp(bp: number, lang: string): string {
  if (bp <= 0) return "";
  const v = bp / 100;
  return lang === "en" ? String(v) : String(v).replace(".", ",");
}

// bpFromRate: the field's text to basis points; null = not a rate between 0
// and 100 with at most two decimals.
export function bpFromRate(text: string): number | null {
  const s = text.trim().replace(",", ".");
  if (s === "") return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return null;
  const bp = Math.round(Number(s) * 100);
  return bp >= 0 && bp <= 10_000 ? bp : null;
}

// changesOf: how many of the two fields differ from what is saved.
export function changesOf(saved: CheckoutValues, now: CheckoutValues): number {
  const a = bpFromRate(saved.rate);
  const b = bpFromRate(now.rate);
  return (a !== b ? 1 : 0) + (saved.flow !== now.flow ? 1 : 0);
}

// sampleService: the Servis line of a bill of 100.000 at the typed rate (the
// help under the field), half-up like the server.
export function sampleService(bp: number, base = 100_000): number {
  return bp > 0 ? Math.floor((base * bp + 5000) / 10_000) : 0;
}
