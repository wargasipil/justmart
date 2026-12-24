// The manual's content model, in plain JavaScript so three places share ONE
// copy of it: the Vite plugin (virtual:manual-pages, virtual:manual-search,
// heading ids), the manual's own unit tests, and frontend_v2's guard test
// (every app page has a manual page + section). Node only (fs).
//
//   src/manual.json      the sections and pages, in menu order
//   src/pages/<slug>.mdx one page each
//
// One MDX source is built twice: /manual/apotek (pharmacy) and /manual/toko
// (retail). A page with `types` exists only in those builds; inside a page,
// <Only type="pharmacy">...</Only> holds text for one type and
// <W k="product" /> prints the shop's own word (the app's glossary).

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const PAGES_DIR = join(ROOT, "src", "pages");

// The app's own glossary (the nouns every `$t(glossary.*)` text nests), read
// from the shared locales so the manual says exactly what the screens say.
const LOCALES = join(ROOT, "..", "frontend", "src", "locales", "id.json");

/** @typedef {"apotek" | "toko"} Variant */
/** @typedef {"pharmacy" | "retail"} ShopType */

/** @type {Record<Variant, { type: ShopType, label: string }>} */
export const VARIANTS = {
  apotek: { type: "pharmacy", label: "Apotek" },
  toko: { type: "retail", label: "Toko" },
};

export const VARIANT_NAMES = /** @type {Variant[]} */ (Object.keys(VARIANTS));

/** @param {string} v @returns {Variant} */
export function variantOf(v) {
  if (v === "apotek" || v === "toko") return v;
  throw new Error(`unknown manual variant "${v}" (apotek or toko)`);
}

// Words the manual uses beyond the app's glossary.
const EXTRA = {
  pharmacy: { shop: "apotek", shopCap: "Apotek" },
  retail: { shop: "toko", shopCap: "Toko" },
};

let glossaryCache;
/** @returns {Record<ShopType, Record<string, string>>} */
export function glossaries() {
  if (!glossaryCache) {
    const id = JSON.parse(readFileSync(LOCALES, "utf8"));
    glossaryCache = {
      pharmacy: { ...id.glossaryPharmacy, ...EXTRA.pharmacy },
      retail: { ...id.glossary, ...EXTRA.retail },
    };
  }
  return glossaryCache;
}

/** @param {Variant} variant */
export function wordsOf(variant) {
  return glossaries()[VARIANTS[variant].type];
}

/**
 * @typedef {{ id: string, title: string }} Section
 * @typedef {{ slug: string, title: string, section: string, description?: string, types?: ShopType[] }} PageInfo
 */

/** @returns {{ sections: Section[], pages: PageInfo[] }} */
export function readCatalog() {
  return JSON.parse(readFileSync(join(ROOT, "src", "manual.json"), "utf8"));
}

/**
 * A title in the shop's words: "Daftar {products}" -> "Daftar obat".
 * @param {string} title @param {Variant} variant
 */
export function titleIn(title, variant) {
  const words = wordsOf(variant);
  return title.replace(/\{([A-Za-z]+)\}/g, (_, k) => {
    if (!(k in words)) throw new Error(`title "${title}": no word {${k}}`);
    return words[k];
  });
}

/** The pages of one build, in menu order, titles in its words. @param {Variant} variant */
export function pagesFor(variant, catalog = readCatalog()) {
  const type = VARIANTS[variant].type;
  return catalog.pages
    .filter((p) => !p.types || p.types.includes(type))
    .map((p) => ({ ...p, title: titleIn(p.title, variant), ...(p.description ? { description: titleIn(p.description, variant) } : {}) }));
}

/** The sections of one build (those with a page), titles in its words. @param {Variant} variant */
export function sectionsFor(variant, catalog = readCatalog()) {
  const pages = pagesFor(variant, catalog);
  return catalog.sections.filter((s) => pages.some((p) => p.section === s.id)).map((s) => ({ ...s, title: titleIn(s.title, variant) }));
}

/** @param {string} slug */
export function pageFile(slug) {
  return join(PAGES_DIR, `${slug}.mdx`);
}

/** @param {string} slug */
export function readPage(slug) {
  return readFileSync(pageFile(slug), "utf8").replace(/\r\n/g, "\n");
}

// ---------------------------------------------------------------- variants

const ONLY_BLOCK = /<Only\s+type=["'](pharmacy|retail)["']\s*>([\s\S]*?)<\/Only>/g;
const WORD = /<W\s+k=["']([A-Za-z]+)["']\s*\/>/g;

/**
 * The MDX source as one build reads it: <Only> blocks of the other type are
 * gone (their content kept for this type) and every <W k=".."/> is the word.
 * @param {string} mdx @param {Variant} variant
 */
export function variantSource(mdx, variant) {
  const type = VARIANTS[variant].type;
  const words = wordsOf(variant);
  return mdx
    .replace(ONLY_BLOCK, (_, t, inner) => (t === type ? inner : ""))
    .replace(WORD, (_, k) => {
      if (!(k in words)) throw new Error(`<W k="${k}" />: no such word (have ${Object.keys(words).join(", ")})`);
      return words[k];
    });
}

// ---------------------------------------------------------------- headings

/**
 * The id of a heading: its text, lower case, accents dropped, every run of
 * other characters one dash. "Posisi keuangan" -> "posisi-keuangan".
 * @param {string} text
 */
export function slugify(text) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Markdown inline syntax off a line: links, code, emphasis, JSX tags. @param {string} s */
export function plainInline(s) {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|\*|_)(.+?)\1/g, "$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The text and id of a heading line ("## Cara menjual <W k="product" />"),
 * the way the built page shows it. Used by the remark plugin that gives the
 * rendered headings their ids, so the anchors the app links to and the ones
 * the guard checks are made by one function.
 * @param {string} line @param {Variant} variant
 */
export function headingOf(line, variant) {
  const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(variantSource(line, variant));
  if (!m) return undefined;
  const text = plainInline(m[2]);
  return { depth: m[1].length, text, id: slugify(text) };
}

/** Lines outside fenced code blocks. @param {string} src */
function proseLines(src) {
  const out = [];
  let fence = false;
  for (const line of src.split("\n")) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (!fence) out.push(line);
  }
  return out;
}

/**
 * The headings of a page in one build (## and ###; # is the page title).
 * @param {string} mdx @param {Variant} variant
 */
export function headingsOf(mdx, variant) {
  const src = variantSource(mdx, variant);
  /** @type {{ depth: number, text: string, id: string }[]} */
  const out = [];
  for (const l of proseLines(src)) {
    const h = /^#{2,3}\s/.test(l) ? headingOf(l, variant) : undefined;
    if (h) out.push(h);
  }
  return out;
}

// ---------------------------------------------------------------- search

/**
 * The search documents of one page: one per section (the text under a ##
 * heading, the intro under the title), with its anchor.
 * @param {PageInfo} page @param {string} mdx @param {Variant} variant
 */
export function searchDocs(page, mdx, variant) {
  const src = variantSource(mdx, variant);
  /** @type {{ id: string, slug: string, anchor: string, page: string, heading: string, text: string }[]} */
  const docs = [];
  let cur = { anchor: "", heading: page.title, lines: /** @type {string[]} */ ([]) };
  const flush = () => {
    const text = plainInline(cur.lines.join(" "));
    if (text || cur.anchor) {
      docs.push({ id: `${page.slug}#${cur.anchor}`, slug: page.slug, anchor: cur.anchor, page: page.title, heading: cur.heading, text });
    }
  };
  for (const raw of proseLines(src)) {
    const line = raw.trim();
    if (/^import\s|^export\s/.test(line)) continue;
    if (/^#\s/.test(line)) continue; // the page title is the doc's `page`
    if (/^##\s/.test(line)) {
      flush();
      const h = headingOf(line, variant);
      cur = { anchor: h.id, heading: h.text, lines: [] };
      continue;
    }
    // <Shot name=".." alt="text" /> and <Video name=".." title="text" />: the
    // alt / title text is searchable too.
    const alt = /(?:alt|title)=["']([^"']*)["']/.exec(line);
    cur.lines.push(alt ? alt[1] : line.replace(/^#{3,6}\s+/, "").replace(/^[-*>|]\s*|^\d+\.\s*/, ""));
  }
  flush();
  return docs;
}

/** Every search document of one build. @param {Variant} variant */
export function allSearchDocs(variant, catalog = readCatalog()) {
  return pagesFor(variant, catalog).flatMap((p) => searchDocs(p, readPage(p.slug), variant));
}

// The MiniSearch options both sides use (the build makes the index, the
// browser loads it): fields searched, fields stored for the result list.
export const SEARCH_OPTIONS = {
  fields: ["page", "heading", "text"],
  storeFields: ["slug", "anchor", "page", "heading", "text"],
  searchOptions: { boost: { heading: 2, page: 1.5 }, prefix: true, fuzzy: 0.2 },
};

// ---------------------------------------------------------------- shots

/** The shots a page asks for: <Shot name="kasir-jual" ... />. @param {string} mdx */
export function shotNames(mdx) {
  return [...mdx.matchAll(/<Shot\s+[^>]*name=["']([\w-]+)["']/g)].map((m) => m[1]);
}

export const SHOT_WIDTHS = [1280, 390];

/** @param {ShopType} type @param {string} name @param {number} width */
export function shotPath(type, name, width) {
  return join(ROOT, "public", "shots", type, `${name}-${width}.webp`);
}

/**
 * Shots a build is missing (page -> file), for the build's check and tests.
 * @param {Variant} variant
 */
export function missingShots(variant, catalog = readCatalog()) {
  const type = VARIANTS[variant].type;
  const out = [];
  for (const p of pagesFor(variant, catalog)) {
    const src = variantSource(readPage(p.slug), variant);
    for (const name of shotNames(src)) {
      for (const w of SHOT_WIDTHS) if (!existsSync(shotPath(type, name, w))) out.push(`${p.slug}: shots/${type}/${name}-${w}.webp`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- videos

// The FAQ tutorial videos (faq/videos/<name>/, recorded from frontend_v2 by
// `make faq-video`) a page plays: <Video name="..." title="..." />. The
// manual ships a compact copy of each, public/videos/<name>.webm, and its
// poster frame, public/videos/<name>.webp (faq/tools/make_manual_video.py).
// One copy serves both builds (dist/videos -> /manual/videos/): the videos
// are recorded in one shop, and the binary embeds both builds.

/** The videos a page plays. @param {string} mdx */
export function videoNames(mdx) {
  return [...mdx.matchAll(/<Video\s+[^>]*name=["']([\w-]+)["']/g)].map((m) => m[1]);
}

/** @param {string} name @param {"webm" | "webp"} ext */
export function videoPath(name, ext) {
  return join(ROOT, "public", "videos", `${name}.${ext}`);
}

/** The FAQ question folder a video comes from. @param {string} name */
export function faqQuestionPath(name) {
  return join(ROOT, "..", "faq", "videos", name, "question.md");
}

/**
 * Videos a build is missing (page -> file), for the build's check and tests.
 * @param {Variant} variant
 */
export function missingVideos(variant, catalog = readCatalog()) {
  const out = [];
  for (const p of pagesFor(variant, catalog)) {
    const src = variantSource(readPage(p.slug), variant);
    for (const name of videoNames(src)) {
      for (const ext of /** @type {const} */ (["webm", "webp"])) if (!existsSync(videoPath(name, ext))) out.push(`${p.slug}: videos/${name}.${ext}`);
    }
  }
  return out;
}

// ---------------------------------------------------------------- links

/**
 * Does `target` ("kasir", "laporan-keuangan#laba-rugi", "" = the first page)
 * exist in this build? Returns the reason when it does not.
 * @param {string} target @param {Variant} variant
 */
export function checkTarget(target, variant, catalog = readCatalog()) {
  const [slug, anchor] = target.split("#");
  const pages = pagesFor(variant, catalog);
  const page = slug === "" ? pages[0] : pages.find((p) => p.slug === slug);
  if (!page) return `no page "${slug}" in /manual/${variant}`;
  if (!anchor) return "";
  const ids = headingsOf(readPage(page.slug), variant).map((h) => h.id);
  return ids.includes(anchor) ? "" : `page "${page.slug}" in /manual/${variant} has no section #${anchor} (has ${ids.join(", ")})`;
}
