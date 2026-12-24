import { describe, expect, it } from "vitest";

import { headingsOf, pagesFor, readPage, shotNames, variantSource } from "../scripts/content.mjs";

// The back-office pages (card UM3): stock, buying, money, settings and the
// account pages, plus "Tampilan lama (/lama)". Each one is written (no draft
// note), says who may use it, shows real screenshots (bar Tampilan lama: the
// screenshot tool serves the new screens only), has task sections the app's
// "?" can open, and states the limits the app enforces.

const PAGES = [
  "produk",
  "kategori",
  "pabrik",
  "batch",
  "mutasi-stok",
  "stok-opname",
  "pindah-stok",
  "gudang",
  "restok",
  "pemasok",
  "retur-ke-pemasok",
  "kesepakatan-harga",
  "kas-dan-bank",
  "laporan-keuangan",
  "pengaturan",
  "pengguna",
  "profil",
  "tampilan-lama",
];

const inBuild = (variant: "apotek" | "toko") => pagesFor(variant).map((p) => p.slug);
const toko = (slug: string) => variantSource(readPage(slug), "toko");
const apotek = (slug: string) => variantSource(readPage(slug), "apotek");

describe("the back-office pages are written, in both builds @MAN-14", () => {
  for (const variant of ["apotek", "toko"] as const) {
    for (const slug of PAGES) {
      it(`${variant}/${slug}: no draft note, roles, screenshots, task sections`, () => {
        expect(inBuild(variant)).toContain(slug);
        const src = variantSource(readPage(slug), variant);
        expect(src).not.toMatch(/sedang ditulis/i);
        expect(src).toMatch(/<Roles>/);
        if (slug !== "tampilan-lama") expect(shotNames(src).length).toBeGreaterThan(0);
        expect(headingsOf(readPage(slug), variant).filter((h) => h.depth === 2).length).toBeGreaterThanOrEqual(2);
      });
    }
  }

  it("Laporan keuangan keeps the sections the app links to and says an accountant must review it", () => {
    const ids = headingsOf(readPage("laporan-keuangan"), "toko").map((h) => h.id);
    for (const id of [
      "posisi-keuangan",
      "laba-rugi",
      "arus-kas",
      "perubahan-ekuitas",
      "catatan-atas-laporan-keuangan",
      "aset-tetap",
      "pajak",
    ]) {
      expect(ids).toContain(id);
    }
    expect(toko("laporan-keuangan")).toMatch(/SAK EMKM, tetapi tetap harus diperiksa akuntan sebelum dipakai resmi/);
  });

  it("states the limits the app enforces", () => {
    expect(toko("restok")).toMatch(/Tidak ada tombol Selesai\. PO menjadi \*\*Selesai\*\* dengan sendirinya/);
    expect(toko("retur-ke-pemasok")).toMatch(/hanya Pemilik dan Admin/);
    expect(toko("retur-ke-pemasok")).toMatch(/Setelah dikirim, retur tidak bisa dibatalkan lagi/);
    expect(toko("kas-dan-bank")).toMatch(/Mutasi di Kas & bank tidak pernah diubah atau dihapus/);
    expect(toko("produk")).toMatch(/Paling banyak 300 label sekali cetak/);
    expect(toko("pindah-stok")).toMatch(/Batch yang sudah kedaluwarsa tidak pernah dipindah/);
    expect(toko("pengaturan")).toMatch(/Jenis usaha \(apotek atau toko\) tidak bisa diganti di Pengaturan/);
    expect(toko("tampilan-lama")).toMatch(/legacy_ui: false/);
  });

  it("speaks the shop's own words: no pharmacy text in the toko build", () => {
    for (const slug of PAGES) {
      expect(toko(slug), slug).not.toMatch(/Apoteker|resep|\bobat\b|golongan/i);
    }
    // The apotek build keeps its own words where the page has them.
    expect(apotek("produk")).toMatch(/resep/i);
    expect(apotek("pengguna")).toMatch(/Apoteker/);
  });
});
