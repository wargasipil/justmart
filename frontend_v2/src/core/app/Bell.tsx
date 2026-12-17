import { AppShell, NotificationBell, NotificationsPage } from "@wargasipil/san-ui-kit";
import type { MouseEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { useAuth } from "../lib/auth";
import { productClient, transferRequestClient } from "../lib/clients";
import { hasRole, MANAGERS } from "../lib/roles";
import { activeWarehouseId } from "../lib/warehouse";
import { keepSeenKeys, lowStockNotes, readSeen, requestNotes, requestSeenKey, seenKey } from "./notifications";

const LIMIT = 50;

// useLowStockNotes reads the bell's items and marks them read on this device:
// low stock (managers only, like the old TopBar bell and ListLowStock's roles)
// and the transfer requests waiting for this viewer's decision (every role:
// a member of a request's source decides it, owner/admin always).
export function useLowStockNotes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const manager = hasRole(user?.role, MANAGERS);
  const signedIn = hasRole(user?.role);
  const q = useQuery({
    queryKey: ["bell", "lowStock", activeWarehouseId()],
    queryFn: async () => (await productClient.listLowStock({ limit: LIMIT })).products,
    enabled: manager,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    meta: { silentError: true },
  });
  const rq = useQuery({
    queryKey: ["transfers", "requests", "bell"],
    queryFn: async () => (await transferRequestClient.listTransferRequests({ allWarehouses: true, awaitingMyApproval: true, limit: LIMIT })).requests,
    enabled: signedIn,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    meta: { silentError: true },
  });
  const [seen, setSeen] = useState(readSeen);
  const products = q.data ?? [];
  const requests = rq.data ?? [];
  const items = useMemo(
    () => [...requestNotes(requests, seen, (k, v) => t(k, v) as string), ...lowStockNotes(products, seen, (k, v) => t(k, v) as string)],
    [requests, products, seen, t],
  );
  const mark = useCallback(
    (ids: readonly string[]) => {
      const next = new Set(seen);
      for (const p of products) if (ids.includes(p.id)) next.add(seenKey(p));
      for (const r of requests) if (ids.includes(requestSeenKey(r))) next.add(requestSeenKey(r));
      keepSeenKeys(next, [...products.map(seenKey), ...requests.map(requestSeenKey)]);
      setSeen(next);
    },
    [seen, products, requests],
  );
  // The bell shows for managers always, for everyone else once a request waits on them.
  const enabled = manager || requests.length > 0;
  return { enabled, items, loading: (q.isPending && manager) || (rq.isPending && signedIn), mark };
}

// Bell is the top bar's notification bell: a panel on desktop, the
// /notifications page on phones (kit NotificationBell 'auto').
export function Bell() {
  const navigate = useNavigate();
  const { enabled, items, mark } = useLowStockNotes();
  if (!enabled) return null;
  const go = (event: MouseEvent<HTMLElement>, to: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button === 1) return;
    event.preventDefault();
    navigate(to);
  };
  return (
    <NotificationBell
      items={items}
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
export function NotificationsScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { items, loading, mark } = useLowStockNotes();
  return (
    <AppShell.Page width="detail" title={t("v2.bell.title")}>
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
