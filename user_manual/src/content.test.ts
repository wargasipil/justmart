import { describe, expect, it } from "vitest";

import {
  checkTarget,
  headingOf,
  headingsOf,
  pagesFor,
  readCatalog,
  readPage,
  SEARCH_OPTIONS as BUILD_OPTIONS,
  searchDocs,
  slugify,
  titleIn,
  variantSource,
  wordsOf,
} from "../scripts/content.mjs";
import { SEARCH_OPTIONS } from "./search";

// The content model both builds and the app's guard test read
// (scripts/content.mjs): one MDX source, two shop types.

describe("variants: one source, two builds @MAN-1", () => {
  const src = [
    "# Daftar <W k=\"productsCap\" />",
    '<Only type="pharmacy">',
    "## Resep dokter",
    "Hanya apotek.",
    "</Only>",
    '<Only type="retail">Hanya toko.</Only>',
    "Cari <W k=\"product\" /> per <W k=\"group\" />.",
  ].join("\n");

  it("keeps only the build's own <Only> text and prints the shop's words", () => {
    const apotek = variantSource(src, "apotek");
    expect(apotek).toContain("Hanya apotek.");
    expect(apotek).not.toContain("Hanya toko.");
    expect(apotek).toContain("Cari obat per golongan.");
    expect(apotek).toContain("# Daftar Obat");

    const toko = variantSource(src, "toko");
    expect(toko).toContain("Hanya toko.");
    expect(toko).not.toContain("Hanya apotek.");
    expect(toko).toContain("Cari produk per kelompok.");
  });

  it("the words are the app's glossary (frontend locales), plus apotek / toko", () => {
    expect(wordsOf("apotek")).toMatchObject({ product: "obat", productCap: "Obat", group: "golongan", shop: "apotek" });
    expect(wordsOf("toko")).toMatchObject({ product: "produk", productCap: "Produk", group: "kelompok", shop: "toko" });
    expect(titleIn("Daftar {products}", "apotek")).toBe("Daftar obat");
    expect(() => variantSource('<W k="nope" />', "toko")).toThrow(/no such word/);
  });

  it("a pharmacy-only page is not in the toko build", () => {
    const apotek = pagesFor("apotek").map((p) => p.slug);
    const toko = pagesFor("toko").map((p) => p.slug);
    expect(apotek).toContain("resep");
    expect(toko).not.toContain("resep");
    expect(toko).toContain("kasir");
    expect(pagesFor("apotek").find((p) => p.slug === "produk")?.title).toBe("Daftar obat");
    expect(pagesFor("toko").find((p) => p.slug === "produk")?.title).toBe("Daftar produk");
  });

  it("headings get ids from their text in the build's words; a heading inside <Only> exists in that build only", () => {
    expect(slugify("Posisi keuangan")).toBe("posisi-keuangan");
    expect(slugify("Kas & bank: saldo")).toBe("kas-bank-saldo");
    expect(headingOf('## Mencari dan menambah <W k="product" />', "apotek")?.id).toBe("mencari-dan-menambah-obat");
    expect(headingsOf(src, "apotek").map((h) => h.id)).toEqual(["resep-dokter"]);
    expect(headingsOf(src, "toko")).toEqual([]);
  });

  it("a link target names an existing page and section, per build", () => {
    expect(checkTarget("kasir", "toko")).toBe("");
    expect(checkTarget("laporan-keuangan#laba-rugi", "apotek")).toBe("");
    expect(checkTarget("", "toko")).toBe("");
    expect(checkTarget("resep", "toko")).toMatch(/no page "resep"/);
    expect(checkTarget("kasir#tidak-ada", "toko")).toMatch(/no section #tidak-ada/);
  });

  it("every page in manual.json has its MDX file with a title, and slugs are unique", () => {
    const { pages, sections } = readCatalog();
    expect(new Set(pages.map((p) => p.slug)).size).toBe(pages.length);
    for (const p of pages) {
      expect(sections.some((s) => s.id === p.section), `${p.slug}: section ${p.section}`).toBe(true);
      expect(readPage(p.slug), p.slug).toMatch(/^# /m);
    }
  });
});

describe("search documents @MAN-2", () => {
  it("one document per section, with its anchor, in the build's words", () => {
    const kasir = pagesFor("apotek").find((p) => p.slug === "kasir")!;
    const docs = searchDocs(kasir, readPage("kasir"), "apotek");
    const pay = docs.find((d) => d.anchor === "menerima-pembayaran");
    expect(pay?.heading).toBe("Menerima pembayaran");
    expect(pay?.text).toContain("Kembalian");
    expect(docs.some((d) => d.anchor === "melampirkan-resep")).toBe(true);

    const toko = searchDocs({ ...kasir, title: "Menjual di Kasir" }, readPage("kasir"), "toko");
    expect(toko.some((d) => d.anchor === "melampirkan-resep")).toBe(false);
    expect(toko.map((d) => d.text).join(" ")).not.toMatch(/<W|<Only/);
  });

  it("the browser loads the index with the options the build made it with", () => {
    expect(SEARCH_OPTIONS).toEqual(BUILD_OPTIONS);
  });
});
