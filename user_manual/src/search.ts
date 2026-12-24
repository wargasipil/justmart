import MiniSearch from "minisearch";

// Search: the index is made at build time from the MDX text of this build
// (scripts/content.mjs searchDocs: one document per section), shipped in the
// bundle as JSON and searched in the browser. No server, works offline.

export interface SearchHit {
  slug: string;
  anchor: string;
  page: string;
  heading: string;
  snippet: string;
}

// The same options the build used (content.mjs SEARCH_OPTIONS): MiniSearch
// needs the fields again to load an index.
export const SEARCH_OPTIONS = {
  fields: ["page", "heading", "text"],
  storeFields: ["slug", "anchor", "page", "heading", "text"],
  searchOptions: { boost: { heading: 2, page: 1.5 }, prefix: true, fuzzy: 0.2 },
};

export function loadIndex(json: string): MiniSearch {
  return MiniSearch.loadJSON(json, SEARCH_OPTIONS);
}

// snippet is the text around the first word of the query that the section
// holds, cut to about `size` characters on word boundaries.
export function snippet(text: string, query: string, size = 140): string {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const lower = text.toLowerCase();
  let at = -1;
  for (const w of words) {
    at = lower.indexOf(w);
    if (at >= 0) break;
  }
  if (text.length <= size) return text;
  const start = Math.max(0, (at < 0 ? 0 : at) - Math.floor(size / 3));
  let s = text.slice(start, start + size);
  if (start > 0) s = `…${s.replace(/^\S*\s/, "")}`;
  if (start + size < text.length) s = `${s.replace(/\s\S*$/, "")}…`;
  return s;
}

// search ranks the sections that hold the whole query as typed (a phrase like
// "uang pas", in any case) first, then the rest in MiniSearch's order: with
// many pages, a common word of the phrase ("uang") would otherwise lift a
// section that only shares that word.
export function search(index: MiniSearch, query: string, limit = 20): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const phrase = q.toLowerCase().replace(/\s+/g, " ");
  const hits = index.search(q);
  const holds = (r: (typeof hits)[number]) =>
    `${r.heading as string} ${r.text as string}`.toLowerCase().replace(/\s+/g, " ").includes(phrase);
  return [...hits.filter(holds), ...hits.filter((r) => !holds(r))]
    .slice(0, limit)
    .map((r) => ({
      slug: r.slug as string,
      anchor: r.anchor as string,
      page: r.page as string,
      heading: r.heading as string,
      snippet: snippet(r.text as string, q),
    }));
}
