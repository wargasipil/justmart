import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import * as pharmacy from "./business/pharmacy/menu";
import * as restaurant from "./business/restaurant/menu";
import * as retail from "./business/retail/menu";
import { APP_ICON_FULL, APP_ICON_SMALL } from "./core/app/AppIcon";

// The Justmart app icon in the browser: one icon for every shop type, every
// file the page points at exists, and the files are the ones rendered from the
// drawings in branding/ (`make icons`). The app root may know every pack.

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");
const read = (p: string) => readFileSync(p, "utf8");

describe("app icon @BRAND-1", () => {
  it("every pack's tab icon is the one Justmart icon", () => {
    for (const pack of [pharmacy, retail, restaurant]) expect(pack.brand.favicon).toBe("/favicon.svg");
  });

  it("index.html links the tab icons, the phone icon and the manifest, and each file exists", () => {
    const html = read(join(ROOT, "index.html"));
    const hrefs = [...html.matchAll(/<link rel="(icon|apple-touch-icon|manifest)"[^>]*href="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(hrefs).toEqual([
      "icon /favicon.svg",
      "icon /favicon-32.png",
      "icon /favicon-16.png",
      "apple-touch-icon /apple-touch-icon.png",
      "manifest /manifest.webmanifest",
    ]);
    for (const h of hrefs) expect(existsSync(join(PUBLIC, h.split(" ")[1]!))).toBe(true);
  });

  it("the manifest names Justmart, is indigo and lists its 192 + 512 icons", () => {
    const m = JSON.parse(read(join(PUBLIC, "manifest.webmanifest")));
    expect(m.name).toBe("Justmart");
    expect(m.theme_color).toBe("#4F46E5");
    expect(m.icons.map((i: { sizes: string }) => i.sizes)).toEqual(["192x192", "512x512"]);
    for (const i of m.icons) expect(existsSync(join(PUBLIC, i.src))).toBe(true);
  });

  it("the SVGs are the branding drawings: SMALL for the tab, FULL for the big logo", () => {
    const branding = join(ROOT, "..", "branding");
    expect(read(join(PUBLIC, APP_ICON_SMALL))).toBe(read(join(branding, "justmart-icon-small.svg")));
    expect(read(join(PUBLIC, APP_ICON_FULL))).toBe(read(join(branding, "justmart-icon.svg")));
    expect(read(join(ROOT, "..", "user_manual", "public", "favicon.svg"))).toBe(read(join(branding, "justmart-icon-small.svg")));
  });

  it("the old per-type tab icons are gone", () => {
    expect(existsSync(join(PUBLIC, "favicon-pharmacy.svg"))).toBe(false);
    expect(existsSync(join(PUBLIC, "favicon-restaurant.svg"))).toBe(false);
  });
});
