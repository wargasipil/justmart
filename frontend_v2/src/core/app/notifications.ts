import type { NotificationItem } from "@wargasipil/san-ui-kit";

// The bell in the top bar. Justmart's only notification today is low stock:
// the products of the active warehouse at or under the shop's low-stock
// threshold (ListLowStock, the old frontend's TopBar bell). Read is kept per
// device: a product counts as read at the stock it had when it was read, so
// it comes back unread when its stock drops further.

export const SEEN_KEY = "justmart_bell_seen";

export interface LowStockLike {
  id: string;
  name: string;
  sku: string;
  unit: string;
  readyStock: bigint;
}

// seenKey is a product at a stock level.
export const seenKey = (p: Pick<LowStockLike, "id" | "readyStock">) => `${p.id}:${p.readyStock}`;

export function readSeen(storage: Pick<Storage, "getItem"> = localStorage): Set<string> {
  try {
    const v = JSON.parse(storage.getItem(SEEN_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

// keepSeen stores the read keys that still match a listed product, so the
// list never grows past the products the bell shows.
export function keepSeen(seen: Set<string>, products: readonly LowStockLike[], storage: Pick<Storage, "setItem"> = localStorage) {
  const live = new Set(products.map(seenKey));
  storage.setItem(SEEN_KEY, JSON.stringify([...seen].filter((k) => live.has(k))));
}

type T = (key: string, vars: Record<string, string>) => string;

// lowStockNotes turns the low-stock products into the bell's items: empty
// shelves first (red), then the rest (amber), each opening its product.
export function lowStockNotes(products: readonly LowStockLike[], seen: Set<string>, t: T): NotificationItem[] {
  const sorted = [...products].sort((a, b) => Number(a.readyStock - b.readyStock) || a.name.localeCompare(b.name));
  return sorted.map((p) => {
    const out = p.readyStock <= 0n;
    return {
      id: p.id,
      title: out ? t("v2.bell.out", { name: p.name }) : t("v2.bell.low", { name: p.name }),
      detail: out ? t("v2.bell.outDetail", { sku: p.sku }) : t("v2.bell.lowDetail", { n: String(p.readyStock), unit: p.unit, sku: p.sku }),
      source: t("v2.bell.source", {}),
      status: out ? "failed" : "warning",
      unread: !seen.has(seenKey(p)),
      href: `/products/${p.id}`,
    };
  });
}

// ---- Transfer requests waiting for the viewer (F3b) ----
// A waiting transfer request whose SOURCE the viewer may decide for (a member
// of it, owner/admin always) is a bell item until someone decides it. Read is
// per device by request id; a decided request drops off the list, and its key
// with it.

export interface RequestLike {
  id: string;
  requestNo: string;
  fromWarehouseName: string;
  toWarehouseName: string;
  requestedByName: string;
  lineCount: number;
}

export const requestSeenKey = (r: Pick<RequestLike, "id">) => `trq:${r.id}`;

// requestNotes turns the waiting requests into bell items (amber), each
// opening its request.
export function requestNotes(requests: readonly RequestLike[], seen: Set<string>, t: T): NotificationItem[] {
  return requests.map((r) => ({
    id: requestSeenKey(r),
    title: t("v2.transfers.req.bell", { no: r.requestNo, to: r.toWarehouseName, from: r.fromWarehouseName, n: String(r.lineCount) }),
    detail: t("v2.transfers.req.bellDetail", { by: r.requestedByName || "—" }),
    source: t("v2.transfers.req.bellSource", {}),
    status: "warning",
    unread: !seen.has(requestSeenKey(r)),
    href: `/inventory/transfers/requests/${r.id}`,
  }));
}

// keepSeenKeys stores the read keys that still match a listed item (any
// kind), so the stored list never outgrows the bell.
export function keepSeenKeys(seen: Set<string>, live: readonly string[], storage: Pick<Storage, "setItem"> = localStorage) {
  const keep = new Set(live);
  storage.setItem(SEEN_KEY, JSON.stringify([...seen].filter((k) => keep.has(k))));
}
