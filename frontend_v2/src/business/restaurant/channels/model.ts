// Saluran penjualan's pure logic (card R9, mockups resto_settings_1 +
// resto_menu_1): the channel form, the price on a channel and the profit per
// portion. The arithmetic mirrors the server's common/channel.go (one rule).
// Unit-tested in model.test.ts (RESTO-108).
import type { MessageInitShape } from "@bufbuild/protobuf";

import type { ChannelInputSchema, ProductChannelPrice, SalesChannel } from "@gen/pos_iface/v1/channel_pb";

export const CK = "pack.restaurant.channels.";

// NEW_ACCOUNT is the account picker's "new wallet" choice.
export const NEW_ACCOUNT = "__new__";

export const ROUND_TO = [1, 100, 500, 1000] as const;

// PRESETS: the three platforms, as the mockup has them (the owner checks
// their own contract): Kasir price +19% / +16%, 20% commission, GoFood's
// Rp 1.000 per order.
export const PRESETS = [
  { name: "GoFood", markupPct: "19", commissionPct: "20", fee: 1000 },
  { name: "GrabFood", markupPct: "19", commissionPct: "20", fee: 0 },
  { name: "ShopeeFood", markupPct: "16", commissionPct: "20", fee: 0 },
] as const;

export interface ChannelDraft {
  name: string;
  markupPct: string;
  roundTo: number;
  commissionPct: string;
  fee: number | null;
  account: string | null; // an account id, NEW_ACCOUNT or nothing yet
  enabled: boolean;
}

export const EMPTY_DRAFT: ChannelDraft = { name: "", markupPct: "0", roundTo: 500, commissionPct: "20", fee: null, account: NEW_ACCOUNT, enabled: true };

// bpOf reads a percentage typed in ("19", "12,5", "12.5") as basis points
// (NaN when it is not a number).
export function bpOf(pct: string): number {
  const s = pct.trim().replace(",", ".");
  if (s === "") return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return Number.NaN;
  return Math.round(Number(s) * 100);
}

// pctOf writes basis points as the form's percentage ("19", "12,5" in id).
export function pctOf(bp: number, lang: "id" | "en" = "id"): string {
  const v = (bp / 100).toFixed(2).replace(/\.?0+$/, "");
  return lang === "id" ? v.replace(".", ",") : v;
}

export function draftOf(c: SalesChannel, lang: "id" | "en" = "id"): ChannelDraft {
  return {
    name: c.name,
    markupPct: pctOf(c.markupBp, lang),
    roundTo: Number(c.roundTo) || 500,
    commissionPct: pctOf(c.commissionBp, lang),
    fee: Number(c.commissionFee),
    account: c.accountId || null,
    enabled: c.enabled,
  };
}

// draftProblem: the form's own checks before it goes to the server.
export function draftProblem(d: ChannelDraft): "name" | "markup" | "commission" | "account" | null {
  if (d.name.trim() === "") return "name";
  const m = bpOf(d.markupPct);
  if (Number.isNaN(m) || m < 0 || m > 20000) return "markup";
  const c = bpOf(d.commissionPct);
  if (Number.isNaN(c) || c < 0 || c > 10000) return "commission";
  if (!d.account) return "account";
  return null;
}

export function inputOf(d: ChannelDraft): MessageInitShape<typeof ChannelInputSchema> {
  const newAccount = d.account === NEW_ACCOUNT;
  return {
    name: d.name.trim(),
    markupBp: bpOf(d.markupPct) || 0,
    roundTo: BigInt(d.roundTo),
    commissionBp: bpOf(d.commissionPct) || 0,
    commissionFee: BigInt(d.fee ?? 0),
    accountId: newAccount ? "" : (d.account ?? ""),
    newAccount,
    enabled: d.enabled,
  };
}

// channelPrice: price + markup, rounded half up to roundTo (0 markup = as is).
export function channelPrice(price: number, markupBp: number, roundTo: number): number {
  if (markupBp <= 0 || price <= 0) return price;
  const r = roundTo < 1 ? 1 : roundTo;
  const num = price * (10000 + markupBp);
  const den = 10000 * r;
  return Math.floor((num + den / 2) / den) * r;
}

// commissionOf: what the platform keeps of an amount (half up) + its fee,
// never more than the amount.
export function commissionOf(amount: number, commissionBp: number, fee: number): number {
  if (amount <= 0) return 0;
  const c = Math.floor((amount * commissionBp + 5000) / 10000) + fee;
  return Math.max(0, Math.min(c, amount));
}

// netPerPortion: what one portion sold on the channel leaves after the
// platform's commission (and its fee, as if the order held one portion) and
// the HPP (null = no HPP known).
export function netPerPortion(p: Pick<ProductChannelPrice, "price" | "commissionBp" | "commissionFee">, hpp: number | null): number | null {
  if (hpp === null) return null;
  const price = Number(p.price);
  return price - commissionOf(price, p.commissionBp, Number(p.commissionFee)) - hpp;
}

// priceDraft: Ubah harga's rows: "" = follow the markup.
export type PriceDraft = Record<string, string>;

export function priceDraftOf(rows: readonly Pick<ProductChannelPrice, "channelId" | "price" | "own">[]): PriceDraft {
  const out: PriceDraft = {};
  for (const r of rows) out[r.channelId] = r.own ? String(r.price) : "";
  return out;
}

// pricesToSave: only what changed, 0 = back to the markup.
export function pricesToSave(rows: readonly Pick<ProductChannelPrice, "channelId" | "price" | "own">[], d: PriceDraft): { channelId: string; price: bigint }[] {
  const out: { channelId: string; price: bigint }[] = [];
  for (const r of rows) {
    const v = (d[r.channelId] ?? "").trim();
    const want = v === "" ? 0 : Number(v);
    const had = r.own ? Number(r.price) : 0;
    if (Number.isFinite(want) && want >= 0 && want !== had) out.push({ channelId: r.channelId, price: BigInt(Math.round(want)) });
  }
  return out;
}
