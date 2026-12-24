import { AppShell, NotificationBell, NotificationsPage } from "@wargasipil/san-ui-kit";
import type { MouseEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { Role } from "@gen/auth_iface/v1/policy_pb";

import { useAuth } from "../lib/auth";
import { financeClient, productClient, shiftClient, transferRequestClient } from "../lib/clients";
import { hasRole, MANAGERS } from "../lib/roles";
import { useActiveWarehouse } from "../lib/warehouse";
import { rolesOf, usePack } from "../pack/active";
import { useUpdateInfo } from "../routes/settings/queries";
import { useOverdueReturns } from "../routes/supplierReturns/queries";
import { money as moneyText } from "../routes/supplierReturns/words";
import { signed } from "../routes/shifts/words";
import { useLang } from "../routes/suppliers/format";
import { ShiftStatus } from "@gen/pos_iface/v1/shift_pb";
import {
  bellCount,
  defaultCashNotes,
  keepSeenKeys,
  lowStockNotes,
  moreLowStockNotes,
  moreSeenKey,
  readSeen,
  requestNotes,
  requestSeenKey,
  returnNotes,
  seenKey,
  shiftNotes,
  shiftSeenKey,
  updateNotes,
} from "./notifications";

const LIMIT = 50;

// useLowStockNotes reads the bell's items and marks them read on this device:
// a new version of the app (the owner only, like the old bell and
// CheckUpdate's role), low stock (managers only, like the old TopBar bell and
// ListLowStock's roles; past the first 50 one item says how many more), and
// the transfer requests waiting for this viewer's decision (every role: a
// member of a request's source decides it, owner/admin always).
export function useLowStockNotes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const pack = usePack();
  const manager = hasRole(user?.role, MANAGERS);
  const owner = user?.role === Role.OWNER;
  // Transfer requests reach the pack's staff (a restaurant's Pelayan and
  // Dapur never move stock: no request is ever theirs to decide).
  const staff = hasRole(user?.role, rolesOf(pack, "staff"));
  const warehouse = useActiveWarehouse();
  const q = useQuery({
    queryKey: ["bell", "lowStock", warehouse],
    queryFn: async () => {
      const res = await productClient.listLowStock({ limit: LIMIT });
      return { products: res.products, total: res.total };
    },
    enabled: manager,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    meta: { silentError: true },
  });
  const rq = useQuery({
    queryKey: ["transfers", "requests", "bell"],
    queryFn: async () => (await transferRequestClient.listTransferRequests({ allWarehouses: true, awaitingMyApproval: true, limit: LIMIT })).requests,
    enabled: staff,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    meta: { silentError: true },
  });
  // Closed cash shifts of the last 3 days, every warehouse (the owner: decision 8).
  const sq = useQuery({
    queryKey: ["bell", "shifts"],
    queryFn: async () =>
      (
        await shiftClient.listShifts({
          status: ShiftStatus.CLOSED,
          closedFrom: BigInt(Math.floor(Date.now() / 1000) - 3 * 86400),
          allWarehouses: true,
          limit: 20,
        })
      ).shifts,
    enabled: owner,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    meta: { silentError: true },
  });
  // The cash accounts Justmart made by itself after the update (v2.0.1): the
  // owner fills in the drawer's opening balance.
  const cq = useQuery({
    queryKey: ["bell", "defaultCash"],
    queryFn: async () => (await financeClient.listWarehouseAccounts({ limit: 1000 })).warehouses,
    enabled: owner,
    staleTime: 5 * 60_000,
    meta: { silentError: true },
  });
  // Supplier returns open 14 days after they left (RT2): Pemilik + Admin.
  const overdue = useOverdueReturns(manager).data ?? [];
  const lang = useLang();
  const shifts = sq.data ?? [];
  const defaultCash = cq.data ?? [];
  const update = useUpdateInfo(owner).data;
  // A pack's own notification sources (card R8: the kitchen's Siap orders).
  // The pack is fixed for the page's life, so the hooks run in a fixed order.
  const packNotes = (pack.bellProviders ?? []).map((p) => p.useNotes());
  const packItems = packNotes.flatMap((n) => n.items);
  const packLoading = packNotes.some((n) => n.loading);
  const [seen, setSeen] = useState(readSeen);
  const products = q.data?.products ?? [];
  const total = Math.max(q.data?.total ?? 0, products.length);
  const requests = rq.data ?? [];
  const items = useMemo(() => {
    const tr = (k: string, v: Record<string, string | number>) => t(k, v) as string;
    return [
      ...packItems.map((i) => ({ ...i, unread: !seen.has(i.id) })),
      ...(owner ? updateNotes(update, seen, tr) : []),
      ...(owner ? defaultCashNotes(defaultCash, seen, tr) : []),
      ...shiftNotes(shifts, seen, tr, (v) => signed(v, lang)),
      ...returnNotes(overdue, seen, tr, (v) => moneyText(v, lang)),
      ...requestNotes(requests, seen, tr),
      ...lowStockNotes(products, seen, tr),
      ...moreLowStockNotes(total, products.length, seen, tr),
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    owner,
    update,
    defaultCash,
    shifts,
    overdue,
    lang,
    requests,
    products,
    total,
    seen,
    t,
    JSON.stringify(packItems.map((i) => [i.id, i.title, i.detail])),
  ]);
  const mark = useCallback(
    (ids: readonly string[]) => {
      const next = new Set(seen);
      for (const p of products) if (ids.includes(p.id)) next.add(seenKey(p));
      // every other item's id is its read key
      for (const i of items) if (ids.includes(i.id) && !products.some((p) => p.id === i.id)) next.add(i.id);
      keepSeenKeys(next, [
        ...products.map(seenKey),
        ...requests.map(requestSeenKey),
        ...shifts.map(shiftSeenKey),
        ...items.filter((i) => !products.some((p) => p.id === i.id)).map((i) => i.id),
        moreSeenKey(total),
      ]);
      setSeen(next);
    },
    [seen, products, requests, shifts, items, total],
  );
  // The bell shows for managers always, for everyone else once a request (or
  // a pack's item) waits on them.
  const enabled = manager || requests.length > 0 || packItems.length > 0;
  const count = bellCount(items, total, products.length);
  return { enabled, items, count, loading: (q.isPending && manager) || (rq.isPending && staff) || packLoading, mark };
}

// Bell is the top bar's notification bell: a panel on desktop, the
// /notifications page on phones (kit NotificationBell 'auto').
export function Bell() {
  const navigate = useNavigate();
  const { enabled, items, count, mark } = useLowStockNotes();
  if (!enabled) return null;
  const go = (event: MouseEvent<HTMLElement>, to: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) return;
    event.preventDefault();
    navigate(to);
  };
  return (
    <NotificationBell
      items={items}
      unreadCount={count}
      limit={6}
      seeAllHref="/notifications"
      onSeeAll={({ event }) => go(event, "/notifications")}
      onMarkRead={({ ids }) => mark(ids)}
      onMarkAllRead={() => mark(items.map((i) => i.id))}
      onOpen={({ item, event }) => {
        mark([item.id]);
        if (item.href) go(event, item.href);
      }}
    />
  );
}

// NotificationsPage is the bell's full list (phones open it from the bell).
// A reading page: width="form" keeps it at the kit's 720 px on a wide screen.
export function NotificationsScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { items, loading, mark } = useLowStockNotes();
  return (
    <AppShell.Page width="form" title={t("v2.bell.title")}>
      <NotificationsPage
        items={items}
        loading={loading}
        onMarkRead={({ ids }) => mark(ids)}
        onMarkAllRead={() => mark(items.map((i) => i.id))}
        onOpen={({ item, event }) => {
          mark([item.id]);
          if (!item.href) return;
          event.preventDefault();
          navigate(item.href);
        }}
      />
    </AppShell.Page>
  );
}
