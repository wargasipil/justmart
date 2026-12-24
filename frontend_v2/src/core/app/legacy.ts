import { createElement } from "react";
import { Navigate, useParams, type RouteObject } from "react-router";

// The old frontend's addresses that the new look moved (bookmarks, links in
// chats, the old TopBar's history). Each one lands on the page that does that
// job now, so no old link ends on "Halaman tidak ditemukan" or, worse, on a
// restock order called "all" (react-router ranks these static paths above
// `purchasing/:id`). Routes that kept their address are not listed; the old
// /settings/<tab> and /analytics/<page> links are redirected by their own
// pages.
//
// `to` may use the old path's params (":id").
export const LEGACY_LINKS: readonly { from: string; to: string }[] = [
  // Inventori: the old index opened Pemasok; products moved to the top level.
  { from: "inventory", to: "/inventory/suppliers" },
  { from: "inventory/products", to: "/products" },
  // Restok: the status tabs became chips (?q=; an unknown chip opens the
  // default one, so "all" works before the list has a Semua chip), and the
  // supplier ledger is each supplier's Tagihan tab (design D4).
  { from: "purchasing/all", to: "/purchasing?q=all" },
  { from: "purchasing/draft", to: "/purchasing?q=draft" },
  { from: "purchasing/sent", to: "/purchasing?q=sent" },
  { from: "purchasing/partial", to: "/purchasing?q=partial" },
  { from: "purchasing/received", to: "/purchasing?q=received" },
  { from: "purchasing/closed", to: "/purchasing?q=closed" },
  { from: "purchasing/voided", to: "/purchasing?q=voided" },
  { from: "purchasing/suppliers", to: "/inventory/suppliers" },
  // Kategori moved under Produk / Obat in v2.1 (card FB1); its v2.0 address
  // still opens it.
  { from: "inventory/categories", to: "/products/categories" },
  { from: "inventory/categories/:id", to: "/products/categories/:id" },
  // Keuangan became Kas & bank. Its per-day report is Kas & bank > Rekap
  // (P7); the formal statements are under Laporan (D9).
  { from: "finance", to: "/cash-bank" },
  { from: "finance/accounts", to: "/cash-bank" },
  { from: "finance/accounts/:id", to: "/cash-bank/:id" },
  { from: "finance/report", to: "/cash-bank/recap" },
];

// legacyTarget fills `to`'s params from the old address's.
export function legacyTarget(to: string, params: Readonly<Record<string, string | undefined>>): string {
  return to.replace(/:([A-Za-z]+)/g, (_, name: string) => encodeURIComponent(params[name] ?? ""));
}

// legacyFor maps an old address to its new one (undefined = not an old
// address): the routes below and the tests use the same table.
export function legacyFor(pathname: string): string | undefined {
  const parts = pathname.replace(/^\/+|\/+$/g, "").split("/");
  for (const { from, to } of LEGACY_LINKS) {
    const pattern = from.split("/");
    if (pattern.length !== parts.length) continue;
    const params: Record<string, string> = {};
    if (pattern.every((seg, i) => (seg.startsWith(":") ? ((params[seg.slice(1)] = decodeURIComponent(parts[i]!)), true) : seg === parts[i]))) {
      return legacyTarget(to, params);
    }
  }
  return undefined;
}

function LegacyRedirect({ to }: { to: string }) {
  const params = useParams();
  return createElement(Navigate, { to: legacyTarget(to, params), replace: true });
}

// legacyRoutes sit inside the signed-in shell: the page they lead to keeps
// its own role gate.
export const legacyRoutes: RouteObject[] = LEGACY_LINKS.map(({ from, to }) => ({
  path: from,
  element: createElement(LegacyRedirect, { to }),
}));
