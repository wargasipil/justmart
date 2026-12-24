# User manual (Panduan)

The user manual is a separate small app in `./user_manual` (Vite + MDX + San UI Kit, React 19), written in
Indonesian only. ONE source is built twice:

| Build | URL | Shop type | Words |
|---|---|---|---|
| apotek | `/manual/apotek/` | `business.type: pharmacy` | Obat, golongan, Apoteker, Resep pages |
| toko | `/manual/toko/` | `retail` (and, until it has its own, `restaurant`) | Produk, kelompok, no Resep |

The release binary embeds both builds (`backend/internal/web/dist_manual`, `//go:embed all:dist_manual`) and serves
them at `/manual` ([internal/web/manual.go](../backend/internal/web/manual.go)): `/manual`, `/manual/` and an unknown
build redirect to the shop's own build (`web.ManualVariant(business.type)`), each build has its own SPA fallback so a
page path or `#heading` deep link always loads. A binary built without the manual (a plain `go build` on a fresh
checkout) sends `/manual` to the app instead. Acceptance rows: [acceptances/app/manual.md](acceptances/app/manual.md)
(MAN-1..10).

## How the app links to it (frontend_v2 only)

- **Panduan** is the last menu item for every role (opens a new tab), and a button on Profil (Akun) on phones.
- **"?"** in the top bar of every page (and in the Kasir's own bar) opens that page's section.
- The map is [core/app/manual.ts](../frontend_v2/src/core/app/manual.ts): `CORE_MANUAL` is a
  `Record<CorePageKey, string>` (`"kasir"`, `"laporan-keuangan#laba-rugi"`), so a new core page does not compile
  without a manual target. A pack adds or overrides targets in `Pack.manual.pages` and names its build in
  `Pack.manual.variant`; a pack without `manual` (restaurant today) shows no Panduan and no "?". Never a type branch
  in core.
- The old screens at `/lama` have no manual links.

## Writing a page

- The catalog is [user_manual/src/manual.json](../user_manual/src/manual.json): sections, then pages
  (`slug`, `title`, `section`, optional `description`, optional `types: ["pharmacy"]` for a page only one build has).
  Titles may use `{product}`, `{products}`, `{productCap}`, `{productsCap}`.
- Each page is `user_manual/src/pages/<slug>.mdx`, starting with `# Title`. `##` / `###` headings become the page's
  table of contents and its anchors; the id is made at BUILD time from the heading text
  (`slugify` in [scripts/content.mjs](../user_manual/scripts/content.mjs)): "Menerima pembayaran" ->
  `#menerima-pembayaran`. Renaming a heading changes its anchor, and the guard test then names every app page that
  pointed at it.
- Components (no import needed):
  - `<W k="product" />` the shop's word for a key of the app's glossary (`frontend/src/locales/id.json`
    `glossary` / `glossaryPharmacy`: product, products, productCap, ...). An unknown key fails the build.
  - `<Only type="pharmacy">...</Only>` (or `"retail"`) text for one build only; the other build's bundle and
    search index never contain it.
  - `<Shot name="kasir-bayar" alt="..." />` a screenshot (see below); `<Steps>`, `<Note tone="warning">`,
    `<Roles>` who may use the page.
- Use the app's own words, taken from `frontend_v2/src/core/locales/id.json` (button and menu names in **bold**),
  never invented ones: San compares the manual with the screens.
- Write in short sentences, task first ("Menerima pembayaran"), one task per `##`.

## Search

`scripts/plugin.mjs` builds a [MiniSearch](https://github.com/lucaong/minisearch) index per build from the MDX text
(one document per heading section, only that build's text) into the bundle (`virtual:manual-search`). The browser
searches it with the same `SEARCH_OPTIONS` (prefix + fuzzy), so search works with no server call and no internet.

## Screenshots

Never hand-made. `justdev manual-shots` ([internal/justdev/manualshots](../backend/internal/justdev/manualshots))
seeds a throwaway demo shop per type (`justdev seed --size small`, in a temp folder, never the dev database), serves
`frontend_v2/dist` with the real server graph on 127.0.0.1, opens each screen in headless Chrome (san_e2e's) with
animations off, waits for it to settle and saves WebP at 1280 and 390 px into
`user_manual/public/shots/<pharmacy|retail>/<name>-<width>.webp` (committed). The manual picks the 390 one on a
phone.

```sh
cd frontend_v2 && node node_modules/vite/bin/vite.js build   # the screens to photograph
bin/justdev manual-shots                     # every shot, both types (~3 min)
bin/justdev manual-shots --type retail --only kasir-bayar
```

To add a shot: add a `Shot` to `manualshots.Shots` (name, path, the selector that says the screen is ready, and
optional `Prepare` / `Steps` to fill a cart or open a dialog), use `<Shot name="..." />` in a page, run the tool.
`TestShotsCoverEveryPage` (MAN-8) fails when a page names a shot the tool does not take, or the tool takes one no page
uses; the manual's build fails when a shot file is missing (`MANUAL_ALLOW_MISSING_SHOTS=1` only warns, for drafting).

- **Pharmacy-only screens** (Resep, Lampirkan resep) set `Types: []string{"pharmacy"}`: the retail shop never opens
  them. `TestShotTypesMatchTheBuilds` (MAN-13) fails when the toko build's text (pages for every shop, minus their
  `<Only type="pharmacy">` blocks) names a pharmacy-only shot.
- **A page whose address is only known after `Prepare`** (an order, a customer, a shift report) leaves `Path` empty
  and calls `s.Open("/orders/" + id)` in `Prepare`.
- **`Prepare` runs once per width** (1280, then 390), in the same demo shop: make it idempotent (the shift shots
  remember the shift they opened in `Shop.lastShift`; the demo resep is made once).
- Shots are taken in list order, and the shift shots depend on it: `shift-buka` (no shift open), `shift-tutup` (opens
  one over the API), `shift-laporan` (closes it), `shift-daftar`.
- A phone list has no row "…" menu: wait for its text (`waitRows(sel, pattern)`), and on a phone the order page's
  "…" is labelled "Aksi lainnya" (desktop "Aksi lain").

## What each page covers (UM2: selling)

Dasbor (owner/admin view + Kasir view), Menjual di Kasir (search, scanner, cart, diskon, pelanggan, resep, cara bayar,
Tempo, after the sale, cancelling a cart, printer per PC, keys), Riwayat pesanan (find, detail, Terima pembayaran,
Refund within the window), Pelanggan (add, edit/archive, Piutang tab), Resep (apotek only: statuses, Resep baru,
Tebus, Ubah/Batalkan, Wajib scan resep), Buka / tutup kasir (open, Kas masuk / keluar, Tutup kasir, Laporan shift,
Shift kasir list, Kasir & laci settings), Analitik (tiles, periode, views, Filter, Kolom / Ekspor CSV). Every rule
stated there was checked on a demo shop and against the code; MAN-11 pins the main limits (refund window 7 days, only
Pemilik / Admin refund, expired stock never sold, Tempo needs a customer, resep 90 days, Ubah only while nothing was
given) and that the toko text never says Apoteker / resep / obat. Long tables scroll sideways in the manual (the
table cells do not wrap), so a table with long cells is written as a list.

## What each page covers (UM3: back office)

Daftar produk / obat (search, add / edit with units, grosir, diskon, pabrik, kategori, expiry defaults, archive, the
product page, import, labels: Barcode | QR, thermal at most 300 a print or A4), Kategori, Pabrik, Batch (expiry,
Tambah batch with the unit and cost per unit, Impor stok, Koreksi stok, Musnahkan, the expiry fix), Mutasi stok, Stok
opname, Pindah stok + permintaan, Gudang, Restok (Buat PO, Ubah, Kirim, Terima barang per unit, cancelling a receipt,
Retur barang, Bayar, when an order is Selesai by itself, Batalkan, the document), Pemasok (+ Retur & saldo), Retur ke
pemasok (pick lots, the form, Kirim, Selesaikan per line, money form, the list, saldo and Kerugian retur), Kesepakatan
harga, Kas & bank (accounts, Akun untuk penjualan, Mutasi, hand entries, pindah dana, reversing, Hitung kas, Rekap,
kategori, Tutup buku), Laporan keuangan (period, download, the SAK EMKM statements, Aset tetap, Pajak = PPh Final UMKM
only; an accountant must review before official use), Pengaturan (every core section: Umum, Cabang, Satuan,
Pencetakan incl. Logo struk, Kasir & laci, Cadangan incl. restore and the pre-upgrade backups, Akses jarak jauh,
Pembaruan; the business type is config.yaml only), Pengguna, Profil saya, and **Tampilan lama (/lama)** (what is
missing there, the shared cart, `web.legacy_ui: false`). Tampilan lama is the only page with no screenshot: the tool
serves frontend_v2's build only. MAN-14 pins the main limits and the toko words; MAN-15 opens every page in both builds.

- The shots tool keeps each area's shots in its own file (`stock.go`, `purchasing.go`, `money.go`, `settings.go`,
  helpers prefixed `stk` / `buy` / `fin` / `cfg`, per-shop state in a `map[*Shop]...` of that file) and `Shots` joins
  the lists in order. Later shots see what earlier ones made in the same demo shop (an expired lot, an open opname, a
  waiting transfer request, the demo supplier returns, PPh Final switched on).

## FAQ videos in the manual (UM4)

The four FAQ tutorial videos (`faq/videos/<slug>/`, recorded from frontend_v2 by
`make faq-video` against `justdev faq-shop`, see [videos.md](videos.md)) play in the
page section each one answers:

| Page › section | Video |
|---|---|
| Riwayat pesanan › Refund (pengembalian barang) | `can-an-order-be-cancelled` |
| Pengaturan › Akses jarak jauh | `how-do-i-add-a-cloudflare-tunnel-token` |
| Batch › Mengimpor stok awal dari file | `how-do-i-enter-existing-stock` |
| Produk › Mencetak label barcode | `how-do-i-print-a-product-barcode-label` |

- **`<Video name="<slug>" title="…" />`** ([src/mdx.tsx](../user_manual/src/mdx.tsx)): a
  `<video controls preload="none">` with a poster, so a page costs nothing until the reader
  presses play. The title is searchable like a shot's alt text.
- **One shared copy, committed**: `user_manual/public/videos/<slug>.webm` (VP9 at the
  capture's 1280x720, 15 fps, ~1.5-3.3 MB) + `<slug>.webp` (the poster, the recorder's
  `poster` mark). Made by `python faq/tools/make_manual_video.py --all` after a re-record;
  never hand-made. The build copies `public/videos` ONCE to `dist/videos` (not into each
  build), served at **`/manual/videos/`** by `internal/web/manual.go` (plain files, 404 when
  missing); a page reads `BASE_URL + "../videos/"` (dev: `BASE_URL + "videos/"`). Both builds
  play the same files, so the binary carries ~11 MB of video once, not twice.
- **Checks**: the build fails on a page playing a video with no copy (same switch as shots,
  `MANUAL_ALLOW_MISSING_SHOTS=1`); `src/videos.test.ts` (MAN-16) pins which section plays
  which video in both builds, that each is an FAQ question with a frontend_v2 recorder, and a
  4 MB budget per copy; `TestManual_ServesTheSharedFaqVideos` (MAN-16) the route; the e2e
  `TestManual_PagePlaysItsFaqVideo` (MAN-17) plays one in a browser.

## Guard test

`frontend_v2/src/manual.test.ts` (MAN-6, part of `npm test`) imports `user_manual/scripts/content.mjs` and checks,
for both builds, that every page of the pharmacy and retail packs (core pages included) points at a page and heading
that exist in that build. Add the manual page (or heading) with the app page.

## Building and bundling

- `cd user_manual && npm ci && npm run build` -> `user_manual/dist/{apotek,toko}` (`scripts/build.mjs` runs Vite
  twice with `MANUAL_VARIANT`). `npm run dev` serves one build on 127.0.0.1:5177 (`MANUAL_VARIANT=toko npm run dev`);
  `npm test` = vitest (MAN-1, MAN-2), `npm run typecheck`.
- Release builds embed it: Makefile `embed-web`, `packaging/windows/embed-web.ps1`, the Dockerfile, and justdev's
  recipe reader (`Recipe.ManualDir` / `ManualEmbedDir`, read from the commit's Makefile so OLD commits still build
  without a manual; MAN-9). The two builds add about 2.7 MB to the binary today (mostly screenshots).
- Browser e2e: `NewShop(t, V2(), Business("pharmacy"), WithManual())` serves `user_manual/dist` (env
  `JUSTMART_E2E_DIST_MANUAL`); a build older than its sources is refused, `make acceptance` rebuilds it.
- frontend_v2's dev server proxies `/manual` to the backend (`JUSTMART_API`, default 127.0.0.1:8080).
