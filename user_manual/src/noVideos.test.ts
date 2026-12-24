import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { pagesFor, readPage, ROOT, variantSource } from "../scripts/content.mjs";

// The manual ships no videos (San's decision for v2.1.0: "instruction is
// enough"). Its pages are written steps and screenshots; the FAQ recordings
// in faq/videos/ stay for the FAQ and YouTube and never reach justmart.exe.

/** Every file under dir (relative paths), or [] when dir does not exist. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(dir, p).replace(/\\/g, "/"));
    }
  };
  walk(dir);
  return out;
}

const VIDEO_TAG = /<Video\b|<video\b/;
const VIDEO_FILE = /\.(webm|mp4|mov|m4v|ogv)$/i;

describe("the manual ships no videos @MAN-16", () => {
  for (const variant of ["apotek", "toko"] as const) {
    it(`${variant}: no page plays a video`, () => {
      const withVideo = pagesFor(variant)
        .filter((p) => VIDEO_TAG.test(variantSource(readPage(p.slug), variant)))
        .map((p) => p.slug);
      expect(withVideo).toEqual([]);
    });
  }

  it("no page source or component has a video tag", () => {
    const src = join(ROOT, "src");
    const hits = filesUnder(src)
      .filter((f) => /\.(mdx|tsx|ts)$/.test(f) && !f.endsWith(".test.ts"))
      .filter((f) => VIDEO_TAG.test(readFileSync(join(src, f), "utf8")));
    expect(hits).toEqual([]);
  });

  it("public/ has no videos folder and no video file", () => {
    expect(existsSync(join(ROOT, "public", "videos"))).toBe(false);
    expect(filesUnder(join(ROOT, "public")).filter((f) => VIDEO_FILE.test(f))).toEqual([]);
  });

  it("a built manual (dist, and the copy embedded in the binary) has no videos", () => {
    for (const dist of [join(ROOT, "dist"), join(ROOT, "..", "backend", "internal", "web", "dist_manual")]) {
      expect(existsSync(join(dist, "videos")), `${dist}/videos`).toBe(false);
      expect(filesUnder(dist).filter((f) => f.split("/").includes("videos") || VIDEO_FILE.test(f))).toEqual([]);
    }
  });
});
