import { describe, expect, it } from "vitest";

import { headingsOf, pagesFor, readPage, shotNames, variantSource } from "../scripts/content.mjs";

// The selling pages (card UM2): Dasbor, Kasir, Riwayat pesanan, Pelanggan,
// Resep (apotek only), Buka / tutup kasir, Analitik. Each one is written (no
// draft note), says who may use it, shows real screenshots in every build it
// is in, and states the limits the app enforces.

const SELLING = ["dasbor", "kasir", "pesanan", "pelanggan", "resep", "shift-kasir", "analitik"];

const inBuild = (variant: "apotek" | "toko") => pagesFor(variant).map((p) => p.slug);

describe("the selling pages are written, in both builds @MAN-11", () => {
  for (const variant of ["apotek", "toko"] as const) {
    for (const slug of SELLING) {
      if (slug === "resep" && variant === "toko") continue;
      it(`${variant}/${slug}: no draft note, roles, screenshots, task sections`, () => {
        expect(inBuild(variant)).toContain(slug);
        const src = variantSource(readPage(slug), variant);
        expect(src).not.toMatch(/sedang ditulis/i);
        expect(src).toMatch(/<Roles>/);
        expect(shotNames(src).length).toBeGreaterThan(0);
        // At least two task sections (## headings) to open from the app's "?".
        expect(headingsOf(readPage(slug), variant).filter((h) => h.depth === 2).length).toBeGreaterThanOrEqual(2);
      });
    }
  }

  it("Resep is in the apotek build only", () => {
    expect(inBuild("apotek")).toContain("resep");
    expect(inBuild("toko")).not.toContain("resep");
  });

  it("states the limits the app enforces", () => {
    const kasir = variantSource(readPage("kasir"), "toko");
    expect(kasir).toMatch(/kedaluwarsa tidak pernah dijual/);
    expect(kasir).toMatch(/tempo selalu butuh pelanggan/);
    const pesanan = variantSource(readPage("pesanan"), "toko");
    expect(pesanan).toMatch(/Batas waktu refund\*\* setelah transaksi, bawaannya 7 hari/);
    expect(pesanan).toMatch(/Hanya Pemilik dan Admin yang bisa melakukannya/);
    const resep = variantSource(readPage("resep"), "apotek");
    expect(resep).toMatch(/90 hari sejak terbit/);
    expect(resep).toMatch(/\*\*Ubah\*\* hanya bisa selama resep masih \*\*Aktif\*\* dan belum ada obat yang diberikan/);
  });

  it("speaks the shop's own words: no pharmacy text in the toko build", () => {
    for (const slug of SELLING.filter((s) => s !== "resep")) {
      const toko = variantSource(readPage(slug), "toko");
      expect(toko, slug).not.toMatch(/Apoteker|resep|\bobat\b/i);
    }
  });
});
