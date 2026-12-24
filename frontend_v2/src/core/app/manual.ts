import type { Pack } from "../pack/types";
import type { CorePageKey, PageKey } from "./pages";

// The user manual (./user_manual, served by the binary at /manual): which
// manual section explains each page. Core lists its own pages here, a pack
// adds its pages through the pack contract (Pack.manual.pages) and names its
// build (Pack.manual.variant: /manual/apotek, /manual/toko). A pack without
// `manual` (the restaurant, for now) shows no Panduan and no "?".
//
// A target is "<page slug>" or "<page slug>#<section id>" in the manual; the
// section id is the heading's text in lower case with dashes (user_manual
// scripts/content.mjs slugify). src/manual.test.ts checks every page of every
// pack against the manual's real pages and headings, per build: a page added
// to the app without a manual page fails it.

export const MANUAL_PREFIX = "/manual";

// Record<CorePageKey, ...>: a new core page that is not listed here does not
// compile.
export const CORE_MANUAL: Record<CorePageKey, string> = {
  dashboard: "dasbor",
  analytics: "analitik",
  balanceSheet: "laporan-keuangan#posisi-keuangan",
  profitLoss: "laporan-keuangan#laba-rugi",
  cashFlow: "laporan-keuangan#arus-kas",
  equity: "laporan-keuangan#perubahan-ekuitas",
  notes: "laporan-keuangan#catatan-atas-laporan-keuangan",
  fixedAssets: "laporan-keuangan#aset-tetap",
  tax: "laporan-keuangan#pajak",
  cashBank: "kas-dan-bank",
  pos: "kasir",
  orders: "pesanan",
  shifts: "shift-kasir",
  shiftReport: "shift-kasir#laporan-shift",
  products: "produk",
  purchasing: "restok",
  suppliers: "pemasok",
  supplierReturns: "retur-ke-pemasok",
  manufacturers: "pabrik",
  categories: "kategori",
  priceAgreements: "kesepakatan-harga",
  batches: "batch",
  movements: "mutasi-stok",
  stocktake: "stok-opname",
  transfers: "pindah-stok",
  customers: "pelanggan",
  myPerformance: "dasbor",
  warehouses: "gudang",
  users: "pengguna",
  settings: "pengaturan",
  profile: "profil",
  notifications: "mulai#notifikasi",
};

// manualTargets is the section of every page of this shop: core's plus the
// pack's (a pack entry for a core key wins). Empty without a manual.
export function manualTargets(pack: Pack): Record<PageKey, string> {
  if (!pack.manual) return {};
  return { ...CORE_MANUAL, ...pack.manual.pages };
}

// manualHome is the manual's first page for this shop ("" = none).
export function manualHome(pack: Pack): string {
  return pack.manual ? `${MANUAL_PREFIX}/${pack.manual.variant}/` : "";
}

// manualHref is the address of a page's manual section, or "" when the shop
// has no manual or the page none.
export function manualHref(pack: Pack, page: PageKey | undefined): string {
  if (!pack.manual || !page) return "";
  const target = manualTargets(pack)[page];
  if (target === undefined) return "";
  return `${manualHome(pack)}${target}`;
}
