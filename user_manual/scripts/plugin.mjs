// The manual's Vite plugin: one build per variant (MANUAL_VARIANT=apotek|toko).
//
//  - virtual:manual-pages   this build's sections, pages (in menu order), the
//                           shop words, and a lazy loader per MDX page. Pages of
//                           the other type are not in it, so not in the bundle.
//  - virtual:manual-search  a MiniSearch index of this build's text, made at
//                           build time: the browser only loads it (offline).
//  - remarkHeadingIds       the id of every heading, from scripts/content.mjs
//                           (the same function the app's guard test uses).
//  - public/                copied without the other type's screenshots and
//                           without videos/ (shared: dist/videos, build.mjs).
//  - buildStart             fails on a missing screenshot or FAQ video.

import { cpSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import MiniSearch from "minisearch";

import {
  allSearchDocs,
  headingOf,
  missingShots,
  missingVideos,
  pageFile,
  pagesFor,
  readCatalog,
  ROOT,
  SEARCH_OPTIONS,
  sectionsFor,
  VARIANTS,
  wordsOf,
} from "./content.mjs";

const PAGES_ID = "virtual:manual-pages";
const SEARCH_ID = "virtual:manual-search";

/** remark plugin: heading ids from the heading's own source line. */
export function remarkHeadingIds(variant) {
  return () => (tree, file) => {
    const src = String(file.value);
    const visit = (node) => {
      if (node.type === "heading" && node.position) {
        const line = src.slice(node.position.start.offset, node.position.end.offset);
        const h = headingOf(line, variant);
        if (h && h.id) {
          node.data = node.data || {};
          node.data.hProperties = { ...(node.data.hProperties || {}), id: h.id };
        }
      }
      for (const c of node.children || []) visit(c);
    };
    visit(tree);
  };
}

/** @param {import("./content.mjs").Variant} variant */
export function manualPlugin(variant) {
  let command = "serve";
  let outDir = "";
  return {
    name: "justmart-manual",
    configResolved(cfg) {
      command = cfg.command;
      outDir = cfg.build.outDir;
    },
    resolveId(id) {
      if (id === PAGES_ID || id === SEARCH_ID) return "\0" + id;
      return null;
    },
    load(id) {
      if (id === "\0" + PAGES_ID) {
        const catalog = readCatalog();
        this.addWatchFile(join(ROOT, "src", "manual.json"));
        const pages = pagesFor(variant, catalog);
        const sections = sectionsFor(variant, catalog);
        const loaders = pages
          .map((p) => `  ${JSON.stringify(p.slug)}: () => import(${JSON.stringify(pageFile(p.slug).replace(/\\/g, "/"))}),`)
          .join("\n");
        return [
          `export const variant = ${JSON.stringify(variant)};`,
          `export const shopType = ${JSON.stringify(VARIANTS[variant].type)};`,
          `export const variantLabel = ${JSON.stringify(VARIANTS[variant].label)};`,
          `export const words = ${JSON.stringify(wordsOf(variant))};`,
          `export const sections = ${JSON.stringify(sections)};`,
          `export const pages = ${JSON.stringify(pages.map(({ slug, title, section, description }) => ({ slug, title, section, description })))};`,
          `export const loaders = {\n${loaders}\n};`,
        ].join("\n");
      }
      if (id === "\0" + SEARCH_ID) {
        const catalog = readCatalog();
        for (const p of pagesFor(variant, catalog)) this.addWatchFile(pageFile(p.slug));
        const ms = new MiniSearch(SEARCH_OPTIONS);
        ms.addAll(allSearchDocs(variant, catalog));
        return `export default ${JSON.stringify(JSON.stringify(ms))};`;
      }
      return null;
    },
    buildStart() {
      if (command !== "build") return;
      const missing = missingShots(variant);
      if (missing.length && process.env.MANUAL_ALLOW_MISSING_SHOTS === "1") {
        this.warn(`screenshots missing for /manual/${variant} (allowed by MANUAL_ALLOW_MISSING_SHOTS):\n  ${missing.join("\n  ")}`);
      } else if (missing.length) {
        this.error(`screenshots missing for /manual/${variant} (run \`justdev manual-shots\`):\n  ${missing.join("\n  ")}`);
      }
      // The FAQ videos a page plays (python faq/tools/make_manual_video.py).
      const videos = missingVideos(variant);
      if (videos.length && process.env.MANUAL_ALLOW_MISSING_SHOTS === "1") {
        this.warn(`videos missing for /manual/${variant} (allowed by MANUAL_ALLOW_MISSING_SHOTS):\n  ${videos.join("\n  ")}`);
      } else if (videos.length) {
        this.error(`videos missing for /manual/${variant} (run \`make faq-video\`, then \`python faq/tools/make_manual_video.py --all\`):\n  ${videos.join("\n  ")}`);
      }
    },
    // public/ minus the other types' screenshots (shots/<type>/...) and minus
    // videos/: the FAQ videos are the same for both types, so scripts/build.mjs
    // copies them ONCE to dist/videos (served at /manual/videos/), rather than
    // twice into a binary that embeds both builds.
    writeBundle() {
      const pub = join(ROOT, "public");
      if (!existsSync(pub)) return;
      const mine = VARIANTS[variant].type;
      for (const e of readdirSync(pub, { withFileTypes: true })) {
        if (e.name === "videos") continue;
        if (e.name === "shots" && e.isDirectory()) {
          if (existsSync(join(pub, "shots", mine))) cpSync(join(pub, "shots", mine), join(outDir, "shots", mine), { recursive: true });
          continue;
        }
        cpSync(join(pub, e.name), join(outDir, e.name), { recursive: true });
      }
    },
  };
}
