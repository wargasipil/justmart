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

type T = (key: string, vars: Record<string, string | number>) => string;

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

// ---- Supplier returns still open 14 days after they were sent (RT2) ----
// Pemilik + Admin (S4 = a): a SENT return with something open 14+ days after
// it left appears ONCE (read per device by return id), opening the return.

export interface OverdueReturnLike {
  id: string;
  returnNo: string;
  supplierName: string;
  daysSinceSent: number;
  openAmount: bigint;
}

export const returnSeenKey = (r: Pick<OverdueReturnLike, "id">) => `rtn:${r.id}`;

export function returnNotes(rows: readonly OverdueReturnLike[], seen: Set<string>, t: T, money: (v: bigint) => string): NotificationItem[] {
  return rows.map((r) => ({
    id: returnSeenKey(r),
    title: t("v2.supplierReturns.bell.title", {
      no: r.returnNo,
      days: String(r.daysSinceSent),
    }),
    detail: t("v2.supplierReturns.bell.detail", {
      supplier: r.supplierName || "—",
      amount: money(r.openAmount),
    }),
    source: t("v2.supplierReturns.bell.source", {}),
    status: "failed",
    unread: !seen.has(returnSeenKey(r)),
    href: `/supplier-returns/${r.id}`,
  }));
}

// ---- More low stock than the bell lists (the old bell's "1-50 of N") ----
// ListLowStock is one page; its total counts every match. When more products
// are low than the bell lists, one extra item says how many more, and the
// badge counts all of them (the old TopBar's badge was the total too).

export const moreSeenKey = (total: number) => `low-more:${total}`;

export function moreLowStockNotes(total: number, shown: number, seen: Set<string>, t: T): NotificationItem[] {
  const more = total - shown;
  if (more <= 0) return [];
  return [
    {
      id: moreSeenKey(total),
      title: t("v2.bell.more", { count: more }),
      detail: t("v2.bell.moreDetail", { shown: String(shown), total: String(total) }),
      source: t("v2.bell.source", {}),
      status: "warning",
      unread: !seen.has(moreSeenKey(total)),
    },
  ];
}

// ---- A new version of the app (owner only: CheckUpdate is the owner's) ----
// The old bell's top row: "Pembaruan tersedia" opening Pengaturan > Pembaruan.
// Read per device by version, so the next release comes back unread.

export interface UpdateLike {
  updateAvailable: boolean;
  latestVersion: string;
}

export const updateSeenKey = (version: string) => `upd:${version}`;

export function updateNotes(info: UpdateLike | undefined, seen: Set<string>, t: T): NotificationItem[] {
  if (!info?.updateAvailable || !info.latestVersion) return [];
  const id = updateSeenKey(info.latestVersion);
  return [
    {
      id,
      title: t("v2.bell.update", { version: info.latestVersion }),
      detail: t("v2.bell.updateDetail", {}),
      source: t("v2.bell.updateSource", {}),
      status: "info",
      unread: !seen.has(id),
      href: "/settings?section=updates",
    },
  ];
}

// ---- Closed cash shifts (the owner; Buka / Tutup kasir, card R4) ----
// Every shift closed in the last days is a bell item opening its report: red
// when the drawer was short, amber when over, green when the cash matched.
// Read per device by shift id; a shift older than the window drops off.

export interface ShiftLike {
  id: string;
  drawerName: string;
  openedByName: string;
  closedByName: string;
  difference: bigint;
  saleCount: number;
}

export const shiftSeenKey = (s: Pick<ShiftLike, "id">) => `shift:${s.id}`;

export function shiftNotes(shifts: readonly ShiftLike[], seen: Set<string>, t: T, money: (v: bigint) => string): NotificationItem[] {
  return shifts.map((s) => {
    const id = shiftSeenKey(s);
    const even = s.difference === 0n;
    return {
      id,
      title: t("v2.shifts.bell.title", { drawer: s.drawerName, who: s.closedByName || s.openedByName }),
      detail: even
        ? t("v2.shifts.bell.detailEven", { n: String(s.saleCount) })
        : t("v2.shifts.bell.detailDiff", { amount: money(s.difference), n: String(s.saleCount) }),
      source: t("v2.shifts.bell.source", {}),
      status: s.difference < 0n ? "failed" : s.difference > 0n ? "warning" : "passed",
      unread: !seen.has(id),
      href: `/shifts/report/${s.id}`,
    };
  });
}

// ---- The cash account Justmart made for a warehouse (the owner, v2.0.1) ----
// After the update every warehouse without a cash account gets "Kas
// <warehouse>" for its cash sales, starting at 0. One item per such account
// tells the owner to fill in the drawer's opening balance, opening the
// account. It shows while the warehouse still uses that account and for
// DEFAULT_CASH_DAYS after it was made; read per device by account id.

export const DEFAULT_CASH_DAYS = 30;

export interface DefaultCashLike {
  warehouseName: string;
  cashAccountId: string;
  defaultCashAccountId: string;
  defaultCashAccountName: string;
  defaultCashAccountCreatedAt: bigint;
}

export const defaultCashSeenKey = (accountId: string) => `autocash:${accountId}`;

export function defaultCashNotes(rows: readonly DefaultCashLike[], seen: Set<string>, t: T, nowSec: number = Date.now() / 1000): NotificationItem[] {
  return rows
    .filter(
      (r) =>
        r.defaultCashAccountId !== "" &&
        r.defaultCashAccountId === r.cashAccountId &&
        nowSec - Number(r.defaultCashAccountCreatedAt) < DEFAULT_CASH_DAYS * 86400,
    )
    .map((r) => {
      const id = defaultCashSeenKey(r.defaultCashAccountId);
      return {
        id,
        title: t("v2.bell.defaultCash", { account: r.defaultCashAccountName, warehouse: r.warehouseName }),
        detail: t("v2.bell.defaultCashDetail", {}),
        source: t("v2.bell.defaultCashSource", {}),
        status: "info",
        unread: !seen.has(id),
        // Opens the account's "Saldo awal" dialog (v2.0.3).
        href: `/cash-bank/${r.defaultCashAccountId}?opening=1`,
      };
    });
}

// bellCount is the badge: the unread items, where the "more low stock" item
// stands for every product it summarizes.
export function bellCount(items: readonly NotificationItem[], total: number, shown: number): number {
  const more = moreSeenKey(total);
  return items.reduce((n, i) => n + (i.unread ? (i.id === more ? Math.max(total - shown, 1) : 1) : 0), 0);
}
