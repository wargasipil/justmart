import MiniSearch from "minisearch";
import { describe, expect, it } from "vitest";

import { allSearchDocs, SEARCH_OPTIONS as BUILD_OPTIONS } from "../scripts/content.mjs";
import { loadIndex, search, snippet } from "./search";

// The search index: made at build time (as scripts/plugin.mjs does), loaded
// and searched in the browser with no server.

function indexOf(variant: "apotek" | "toko") {
  const ms = new MiniSearch(BUILD_OPTIONS);
  ms.addAll(allSearchDocs(variant));
  return loadIndex(JSON.stringify(ms));
}

describe("search index @MAN-2", () => {
  it("finds a section by a word in its text and links to its anchor", () => {
    const hits = search(indexOf("toko"), "uang pas");
    expect(hits[0]).toMatchObject({ slug: "kasir", anchor: "menerima-pembayaran", heading: "Menerima pembayaran" });
    expect(hits[0]!.snippet.toLowerCase()).toContain("uang");
    expect(search(indexOf("toko"), "kembalian").some((h) => h.anchor === "menerima-pembayaran")).toBe(true);
  });

  it("matches a prefix and a small typo", () => {
    expect(search(indexOf("toko"), "kembali").some((h) => h.slug === "kasir")).toBe(true);
    expect(search(indexOf("toko"), "kembaliam").some((h) => h.slug === "kasir")).toBe(true);
  });

  it("each build finds only its own text", () => {
    expect(search(indexOf("apotek"), "lampirkan resep").some((h) => h.anchor === "melampirkan-resep")).toBe(true);
    expect(search(indexOf("toko"), "lampirkan resep").some((h) => h.anchor === "melampirkan-resep")).toBe(false);
    expect(search(indexOf("apotek"), "obat").length).toBeGreaterThan(0);
  });

  it("an empty query finds nothing", () => {
    expect(search(indexOf("toko"), "   ")).toEqual([]);
  });

  it("a snippet is cut around the word, on word boundaries", () => {
    const text = `${"awal ".repeat(40)}kata kunci di tengah ${"akhir ".repeat(40)}`;
    const s = snippet(text, "kunci", 60);
    expect(s).toContain("kunci");
    expect(s.startsWith("…")).toBe(true);
    expect(s.endsWith("…")).toBe(true);
    expect(snippet("pendek", "x")).toBe("pendek");
  });
});
