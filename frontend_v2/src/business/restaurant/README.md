# Restaurant pack

The restaurant business pack (rumah makan, kedai kopi, bakery): loaded only in
a shop whose `config.yaml` says `business.type: restaurant`. It fills the same
contract as `../pharmacy` and `../retail` (`src/core/pack/types.ts`). It may
import `src/core`, never another pack; core never imports it
(`src/packs.test.ts`).

San's product decisions, the accepted screens (mockups `resto_*.png`) and the
build order live in the justmart-development skill reference
`references/restaurant-pack.md`.

## What R1 (the skeleton) put here

- `menu.ts`: the pages and sidebar of the resto mockups (Dasbor, Kasir,
  Pesanan, Menu, Bahan baku, Inventori, Pembelian, Pelanggan, Analitik,
  Laporan, Kas & bank; Pengguna, Pengaturan), the roles (Pemilik, Admin, Kasir,
  **Pelayan** = WAITER, **Dapur** = KITCHEN; a leftover Apoteker is a Kasir),
  the utensils brand (`public/favicon-restaurant.svg`) and features.
- `routes.tsx`: Menu = core's catalog list narrowed to `ProductKind.ITEM`;
  Bahan baku (`/ingredients`) = the same list narrowed to
  `ProductKind.INGREDIENT` with this pack's words; the Pelayan's Meja
  (`/tables`, card R7: `tables/`) and the kitchen screen (`/kitchen`, card R8:
  `kitchen/`, with Pengaturan ▸ Dapur & printer, BATAL and the void log
  `/voids`) are work routes; "/" sends a Pelayan to Meja and Dapur to the kitchen; the Kasir at
  `/pos` is the pack's own (`kasir/`, card R5, see below).
- `restaurantPack.ts`: the pack (texts under `pack.restaurant.*`, the glossary:
  Menu, Bahan baku, Pesanan).

Card R9 added `channels/` (Saluran penjualan: Pengaturan section, the menu
item's Harga per saluran tab, the Kasir's Ojol channel picker and the order
page's channel card).

Card R10 added `reports/` (the owner's Dasbor, mockup resto_dash_1; Analitik's
tabs, resto_ana_1; Pesanan's Jenis / Pelayan / Bayar columns and Belum bayar /
order-type chips through core's `orderList` slot, resto_orders_1). The
restaurant v1 build order is complete.

Later cards added `recipes/` (R2: Menu item + Bahan baku pages), `checkout/`
(R3: Pengaturan ▸ Servis & pembayaran), `options/` (R6: the options dialog and
the Pilihan tab) and `kasir/` (R5: the Kasir resto, mockup resto_kasir_1:
`KasirPage` + `useKasir`, pure rules in `kasir/model.ts`, parts MenuGrid /
Bill / PayBlock / Phone / Keys). Detail: `docs/restaurant.md`.

Server side: `internal/business` accepts the type; WAITER and KITCHEN exist in
`auth_iface.Role` (migration 00075) and reach only what their proto
`allowed_roles` list (pinned by `internal/auth/restaurant_policy_test.go`);
`products.product_kind` (ITEM | INGREDIENT) is core and `SaleService.AddItem`
refuses an ingredient. `justdev seed --type restaurant` seeds Kedai Senja.

## Next (build order)

R2 recipes (core engine) -> R3 service charge + split payment -> R4 shifts
(core) -> R6 options -> R5 Kasir resto -> R7 tables/open bills -> R8 tickets +
KDS -> R9 ojol channels -> R10 reports. Each card adds its services to the
server's pack gate table (`backend/internal/business/gate.go`) and widens the
WAITER / KITCHEN grants on purpose.
