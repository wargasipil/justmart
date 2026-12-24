import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

import * as pharmacy from "./business/pharmacy/menu";
import * as restaurant from "./business/restaurant/menu";
import * as retail from "./business/retail/menu";
import { CORE_MANUAL, manualHref, manualTargets } from "./core/app/manual";
import { PAGES, pagesOf } from "./core/app/pages";
import type { Pack } from "./core/pack/types";

// The manual guard: every page of the app (core's and each pack's) names a
// section of the user manual (core/app/manual.ts + Pack.manual), and that
// page and heading exist in the pack's own build (/manual/apotek or
// /manual/toko). A page added to the app without a manual page fails here.
//
// The manual's pages and heading ids come from user_manual/scripts/content.mjs,
// the same code the manual's build uses to give its headings their ids.

interface Content {
  VARIANT_NAMES: string[];
  checkTarget(target: string, variant: string): string;
  pagesFor(variant: string): { slug: string }[];
}

const content = (): Promise<Content> =>
  import(/* @vite-ignore */ pathToFileURL(join(__dirname, "..", "..", "user_manual", "scripts", "content.mjs")).href) as Promise<Content>;

const packOf = (m: typeof pharmacy | typeof retail | typeof restaurant, type: Pack["type"]) =>
  ({ type, pages: m.pages, menuLayout: m.menuLayout, manual: "manual" in m ? m.manual : undefined }) as unknown as Pack;

const packs = [packOf(pharmacy, "pharmacy"), packOf(retail, "retail")];

describe("every app page has its manual section @MAN-6", () => {
  it("the pharmacy and retail packs each name a manual build", async () => {
    const { VARIANT_NAMES } = await content();
    expect(packs.map((p) => p.manual?.variant)).toEqual(["apotek", "toko"]);
    for (const p of packs) expect(VARIANT_NAMES).toContain(p.manual!.variant);
  });

  it("every core page is in the core map", () => {
    expect(Object.keys(CORE_MANUAL).sort()).toEqual(Object.keys(PAGES).sort());
  });

  for (const pack of packs) {
    it(`${pack.type}: every page (core + pack) opens an existing page and section of /manual/${pack.manual!.variant}`, async () => {
      const { checkTarget } = await content();
      const targets = manualTargets(pack);
      const problems: string[] = [];
      for (const key of Object.keys(pagesOf(pack))) {
        const target = targets[key];
        if (target === undefined) {
          problems.push(`${key}: no manual section (add it to core/app/manual.ts or the pack's manual.pages)`);
          continue;
        }
        const why = checkTarget(target, pack.manual!.variant);
        if (why) problems.push(`${key} -> ${target}: ${why}`);
      }
      expect(problems).toEqual([]);
    });
  }

  it("the links are /manual/<build>/<page>#<section>", () => {
    expect(manualHref(packs[0]!, "prescriptions")).toBe("/manual/apotek/resep");
    expect(manualHref(packs[1]!, "profitLoss")).toBe("/manual/toko/laporan-keuangan#laba-rugi");
    expect(manualHref(packs[1]!, "prescriptions")).toBe("");
    expect(manualHref(packOf(restaurant, "restaurant"), "dashboard")).toBe("");
  });

  it("a pharmacy-only manual page is not in the toko build", async () => {
    const { pagesFor } = await content();
    expect(pagesFor("apotek").map((p) => p.slug)).toContain("resep");
    expect(pagesFor("toko").map((p) => p.slug)).not.toContain("resep");
  });
});
