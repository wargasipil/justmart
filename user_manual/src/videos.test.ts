import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { faqQuestionPath, missingVideos, pagesFor, readPage, ROOT, variantSource, videoNames, videoPath } from "../scripts/content.mjs";

// The FAQ tutorial videos (card UM4): each of the four FAQ questions is a
// recording of frontend_v2 (frontend_v2/tests/faq/<name>.rec.ts, `make
// faq-video`) and plays in the manual page section it answers, in both
// builds. The manual ships a compact copy + poster (public/videos, made by
// faq/tools/make_manual_video.py), embedded in justmart.exe, so each copy has a
// size budget.

const EXPECTED: { page: string; section: string; video: string }[] = [
  { page: "pesanan", section: "Refund (pengembalian barang)", video: "can-an-order-be-cancelled" },
  { page: "pengaturan", section: "Akses jarak jauh", video: "how-do-i-add-a-cloudflare-tunnel-token" },
  { page: "batch", section: "Mengimpor stok awal dari file", video: "how-do-i-enter-existing-stock" },
  { page: "produk", section: "Mencetak label barcode", video: "how-do-i-print-a-product-barcode-label" },
];

// The most one manual copy may weigh (it rides in every justmart.exe).
const MAX_VIDEO_BYTES = 4 * 1024 * 1024;

/** The `## ` section each <Video> of a page sits in. */
function videoSections(src: string): Map<string, string> {
  const out = new Map<string, string>();
  let section = "";
  for (const line of src.split(/\r?\n/)) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) section = h[1].trim();
    for (const name of videoNames(line)) out.set(name, section);
  }
  return out;
}

describe("the FAQ videos play in the manual @MAN-16", () => {
  for (const variant of ["apotek", "toko"] as const) {
    for (const e of EXPECTED) {
      it(`${variant}/${e.page} plays ${e.video} in "${e.section}"`, () => {
        expect(pagesFor(variant).map((p) => p.slug)).toContain(e.page);
        const sections = videoSections(variantSource(readPage(e.page), variant));
        expect(sections.get(e.video)).toBe(e.section);
      });
    }
    it(`${variant}: every video a page plays is shipped (webm + poster)`, () => {
      expect(missingVideos(variant)).toEqual([]);
    });
  }

  const all = new Set(
    (["apotek", "toko"] as const).flatMap((v) => pagesFor(v).flatMap((p) => videoNames(variantSource(readPage(p.slug), v)))),
  );

  it("every video is an FAQ question with its frontend_v2 recorder", () => {
    expect([...all].sort()).toEqual(EXPECTED.map((e) => e.video).sort());
    for (const name of all) {
      expect(existsSync(faqQuestionPath(name)), `faq/videos/${name}/question.md`).toBe(true);
      expect(existsSync(join(ROOT, "..", "frontend_v2", "tests", "faq", `${name}.rec.ts`)), `frontend_v2/tests/faq/${name}.rec.ts`).toBe(true);
    }
  });

  it("each shipped copy stays within its size budget", () => {
    for (const name of all) {
      const webm = videoPath(name, "webm");
      if (!existsSync(webm)) continue; // reported by the missing-video check
      expect(statSync(webm).size, `${name}.webm`).toBeLessThanOrEqual(MAX_VIDEO_BYTES);
    }
  });
});
