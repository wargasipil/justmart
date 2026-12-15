import { PriceAgreementValidity } from "@gen/inventory_iface/v1/price_agreement_pb";

// The Kesepakatan harga list's rules, pure and unit-tested (model.test.ts):
// a row's status, the quick status chips and how each maps onto the server's
// `validity` filter, the "last bought" line under the agreed price, the
// supplier groups of a page and the "Masa berlaku" wording.
//
// Days are ISO "YYYY-MM-DD" strings (the wire format of valid_from /
// valid_until), so they compare as text. "Today" is the browser's local day;
// the server's validity filter uses the server's local day (same shop, same
// zone in practice).

// The fields of a PriceAgreement the rules read (the generated message
// satisfies it; tests build plain objects).
export interface AgreementLike {
  supplierId: string;
  validFrom: string;
  validUntil: string;
  active: boolean;
  price: bigint;
  lastPurchasePrice: bigint;
}

// An agreement ending within this many days (today counted as 0) is
// "Segera habis" (kit ENDING_DAYS). With no end date it never is.
export const ENDING_DAYS = 30;

export type AgreementStatus = "active" | "ending" | "upcoming" | "expired" | "archived";

const dayNo = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) / 86_400_000;
};

// daysLeft is how many days an agreement still runs after `today` (0 = ends
// today); null when it has no end date.
export const daysLeft = (a: Pick<AgreementLike, "validUntil">, today: string): number | null =>
  a.validUntil ? dayNo(a.validUntil) - dayNo(today) : null;

// statusOf: archived first (whatever its dates), then upcoming (starts after
// today), expired (ended before today), ending (in force, ends within
// ENDING_DAYS), else active. Empty dates are open-ended, like the server.
export function statusOf(a: Pick<AgreementLike, "validFrom" | "validUntil" | "active">, today: string): AgreementStatus {
  if (!a.active) return "archived";
  if (a.validFrom && a.validFrom > today) return "upcoming";
  if (a.validUntil && a.validUntil < today) return "expired";
  const left = daysLeft(a, today);
  return left !== null && left <= ENDING_DAYS ? "ending" : "active";
}

// The quick status chips. "current" (Sedang berlaku) holds ending ones too,
// so the list opens on every price that counts today. "archived" shows only
// while the filter "Tampilkan diarsipkan" is on.
export type AgrChip = "current" | "ending" | "upcoming" | "expired" | "archived";

export const chipsOf = (archived: boolean): AgrChip[] =>
  archived ? ["current", "ending", "upcoming", "expired", "archived"] : ["current", "ending", "upcoming", "expired"];

// How a chip is asked of the server. The server knows CURRENT / UPCOMING /
// EXPIRED (active agreements only by default) and active + archived
// (include_inactive); it has no "ending soon" and no "archived only" filter,
// so those two chips read the capped list of the nearest server filter and
// narrow it with inChip (client side). The date chips never show archived
// rows: an archived agreement holds no price, whatever its dates.
export interface ChipRequest {
  validity: PriceAgreementValidity;
  includeInactive: boolean;
  // client: the server's answer is narrowed by inChip and paged here.
  client: boolean;
}

export function chipRequest(chip: AgrChip): ChipRequest {
  switch (chip) {
    case "current":
      return { validity: PriceAgreementValidity.CURRENT, includeInactive: false, client: false };
    case "upcoming":
      return { validity: PriceAgreementValidity.UPCOMING, includeInactive: false, client: false };
    case "expired":
      return { validity: PriceAgreementValidity.EXPIRED, includeInactive: false, client: false };
    case "ending":
      return { validity: PriceAgreementValidity.CURRENT, includeInactive: false, client: true };
    case "archived":
      return { validity: PriceAgreementValidity.UNSPECIFIED, includeInactive: true, client: true };
  }
}

// inChip narrows the server's answer for a client chip.
export function inChip(a: AgreementLike, chip: AgrChip, today: string): boolean {
  const s = statusOf(a, today);
  if (chip === "current") return s === "active" || s === "ending";
  return s === chip;
}

// pageOf cuts one page from a client-filtered list.
export const pageOf = <T>(rows: readonly T[], page: number, size: number): T[] => rows.slice(page * size, (page + 1) * size);

// overBy is how much the last purchase from this supplier cost above the
// agreed price (the red "terakhir beli Rp X (+diff)" line), per 1 of the
// agreement's unit; 0 when never bought or not above.
export function overBy(a: Pick<AgreementLike, "price" | "lastPurchasePrice">): bigint {
  if (a.lastPurchasePrice <= 0n) return 0n;
  const d = a.lastPurchasePrice - a.price;
  return d > 0n ? d : 0n;
}

// diffText is the signed difference "+3.000" / "-1.500" / "0" in id-ID
// grouping (whole rupiah).
export function diffText(diff: bigint): string {
  const sign = diff > 0n ? "+" : diff < 0n ? "-" : "";
  const abs = diff < 0n ? -diff : diff;
  return sign + abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

// SupplierGroup is one heading of the table: the supplier and how many of
// THIS page's rows sit under it (the server pages rows, not groups).
export interface SupplierGroup {
  id: string;
  count: number;
}

// supplierGroups orders a page's suppliers by name (unknown names last, by
// id) and counts their rows.
export function supplierGroups(rows: readonly Pick<AgreementLike, "supplierId">[], nameOf: (id: string) => string | undefined): SupplierGroup[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.supplierId, (counts.get(r.supplierId) ?? 0) + 1);
  const key = (id: string) => (nameOf(id) ?? "\uffff" + id).toLocaleLowerCase("id");
  return [...counts.entries()]
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => key(a.id).localeCompare(key(b.id), "id"));
}

// period is "Masa berlaku" as parts the page words: both days, only a start
// ("1 Jan 2027 – tanpa batas"), only an end ("s/d 31 Des 2026") or none.
export type Period =
  | { kind: "range"; from: string; until: string }
  | { kind: "from"; from: string }
  | { kind: "until"; until: string }
  | { kind: "open" };

export function periodOf(a: Pick<AgreementLike, "validFrom" | "validUntil">): Period {
  if (a.validFrom && a.validUntil) return { kind: "range", from: a.validFrom, until: a.validUntil };
  if (a.validFrom) return { kind: "from", from: a.validFrom };
  if (a.validUntil) return { kind: "until", until: a.validUntil };
  return { kind: "open" };
}

// The status colours (kit StatusBadge tones): in force green, ending amber,
// upcoming indigo, expired and archived grey.
const tones = { active: "passed", ending: "warning", upcoming: "info", expired: "skipped", archived: "skipped" } as const;
export const toneOf = (s: AgreementStatus) => tones[s];
