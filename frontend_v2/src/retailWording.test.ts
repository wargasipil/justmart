import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import oldEn from "@locales/en.json";
import oldId from "@locales/id.json";

import v2en from "./core/locales/en.json";
import v2id from "./core/locales/id.json";
import retailPack from "./business/retail/retailPack";

// The retail wording guard (F9r's check, kept as a test): every text a retail
// shop can see must read like a shop, not a pharmacy. It collects the text
// keys core and the retail pack refer to (t("..."), labelKey: "...", and
// `${K}...` with K a "prefix." constant of the same file), resolves them the
// way the app does in a retail shop (old locales + the v2 layer + screen texts
// + the retail glossary, `$t(...)` nesting followed), and looks for pharmacy
// words. A key that is only ever shown where the pack sells on prescription
// (features.prescriptions) or that is legitimately about the other business
// type goes in ALLOWED with the reason. Runs over id and en.

const SRC = dirname(fileURLToPath(import.meta.url));
type Tree = Record<string, unknown>;

// Pharmacy words, matched case-insensitively at a word start.
const WORDS = [
  "resep", "apoteker", "apotek", "obat", "golongan", "bpom", "pasien", "dokter", "farmasi", "racikan",
  "prescription", "pharmacist", "pharmacy", "medicine", "medication", "patient", "doctor", "drug",
];
const PATTERN = new RegExp(`(^|[^\\p{L}])(${WORDS.join("|")})`, "iu");

// Keys (or key prefixes ending in ".") a retail shop never sees, with why.
// Checked by hand against the code that renders each (2026-12-18, P9).
const ALLOWED: Record<string, string> = {
  // Only rendered where the pack sells on prescription (features.prescriptions).
  "inventory.products.prescriptionRequired": "product form Perlu resep switch, pharmacy only",
  "inventory.products.expiryDefaultRxNote": "product form note under the Rx switch, pharmacy only",
  "inventory.products.rxShort": "product detail Resep badge, pharmacy only",
  "v2.products.form.sec.rxExpiry": "product form section title in a pharmacy (retail: sec.expiry)",
  "prescriptions.": "customer page Resep tab, pharmacy only",
  "v2.customers.rx.": "customer page Resep tab, pharmacy only",
  "v2.customers.tile.rx": "customer page Resep tiles, pharmacy only",
  "v2.categories.rx": "category Perlu resep mark, pharmacy only",
  "v2.categories.form.rx": "category Perlu resep switch, pharmacy only",
  // The recipe engine (card R2): only a recipe item (a restaurant's menu)
  // shows them, and only the restaurant pack calls RecipeService.
  "serverErrors.recipe.": "RecipeService refusals, restaurant recipe screens only",
  // Card E5: the typed forms of the same refusals (docs/errors.md). RecipeService
  // and ModifierService are restaurant-only in the server's pack gate.
  "serverErrors.recipeService.": "RecipeService refusals, restaurant only",
  "serverErrors.modifierService.componentHasRecipe": "ModifierService refusal, restaurant only",
  "serverErrors.entities.recipeLine": "only a RecipeService refusal names this entity (restaurant only)",
  "v2.pos.fromRecipe": "till row of an item with a recipe, restaurant only",
  "v2.categories.detail.factRule": "category Resep fact row, pharmacy only",
  "v2.categories.detail.rxYes": "category Resep fact row, pharmacy only",
  "v2.categories.detail.rxNo": "category Resep fact row, pharmacy only",
  "v2.settings.gen.scan": "Wajib scan resep setting, pharmacy only",
  "v2.pos.rx": "POS prescription bars, picker and line marks (CartAlerts / rxGate, pharmacy only)",
  "v2.pos.pickRx": "POS Resep picker, opened only from CartAlerts (pharmacy only)",
  "v2.pos.allergy": "patient allergy bar in CartAlerts (pharmacy only)",
  "v2.pos.key.rx": "F5 key hint, KeyHints pharmacy only",
  "v2.pos.problem.rx": "finish problem only under the prescription gate",
  "v2.dashboard.todo.activeRx": "ownerTodos adds it only in a pharmacy",
  "v2.dashboard.todo.rxWaiting": "shiftTodos adds it only in a pharmacy",
  "v2.orders.rx": "order Informasi Resep row, pharmacy only",
  "v2.users.right.prescriptions": "access matrix Resep row, pharmacy only (matrixRights)",
  "v2.users.roleText.apoteker": "Apoteker role option, pharmacy only (pack roles.assignable)",
  // Only reached through a dynamic key over the whole subtree; never shown.
  "inventory.products.rx": "inventory.products.${column}: rx is not a v2 column",
  "inventory.products.importHelp": "inventory.products.${column}: old import help, not a column",
  // Server refusals that only a pharmacy can get.
  "serverErrors.prescription.": "PrescriptionService is refused outside a pharmacy",
  // Card E2: the typed forms of the same refusals (docs/errors.md).
  "serverErrors.prescriptionService.": "PrescriptionService is refused outside a pharmacy",
  "serverErrors.entities.prescription": "only a prescription refusal names this entity (pharmacy only)",
  "serverErrors.fields.issuedAt": "prescription form field, pharmacy only",
  "serverErrors.fields.issuerName": "prescription form field, pharmacy only",
  "serverErrors.fields.prescription": "prescription request fields, pharmacy only",
  "serverErrors.sale.rx": "the till's prescription gate (assertRxCovers / attach), pharmacy only",
  "serverErrors.saleService.rx": "the till's prescription gate (assertRxCovers / attach), pharmacy only",
  "serverErrors.batch.expiryRequired": "no-expiry refused only for a prescription product in a pharmacy",
  "serverErrors.purchasing.expiryRequired": "no-expiry refused only for a prescription product in a pharmacy",
  "serverErrors.purchasing.expiryPast": "receiving an expired lot is refused only in a pharmacy (retail warns)",
  // Legitimately names the other business type or the leftover role.
  "v2.pack.types.pharmacy": "the business-type change notice names the old type",
  "dashboard.roles.apoteker": "a user left as Apoteker from pharmacy days (P1: works as Kasir)",
  "v2.products.imp.change.prescription": "only reported when the import file has a prescription column",
};

function screenTexts(lang: "en" | "id"): Tree {
  const out: Tree = {};
  const routes = join(SRC, "core", "routes");
  for (const d of readdirSync(routes, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try {
      out[d.name] = JSON.parse(readFileSync(join(routes, d.name, `texts.${lang}.json`), "utf8"));
    } catch {
      /* no texts for this screen */
    }
  }
  return out;
}

function treeFor(lang: "en" | "id"): Tree {
  const old = (lang === "en" ? oldEn : oldId) as Tree;
  const v2 = (lang === "en" ? v2en : v2id) as Tree;
  const pack = retailPack.locales[lang];
  return {
    ...old,
    ...v2,
    ...pack,
    v2: { ...((v2.v2 as Tree | undefined) ?? {}), ...screenTexts(lang) },
    // core/lib/i18n.ts merges serverErrors per group (typed errors' texts
    // next to the shared token texts).
    serverErrors: mergeGroups(old.serverErrors as Tree | undefined, v2.serverErrors as Tree | undefined),
    glossary: retailPack.glossary[lang],
  };
}

function mergeGroups(a: Tree = {}, b: Tree = {}): Tree {
  const out: Tree = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = { ...((a[k] as Tree | undefined) ?? {}), ...(v as Tree) };
  return out;
}

function lookup(tree: Tree, key: string): unknown {
  let cur: unknown = tree;
  for (const part of key.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Tree)[part];
  }
  return cur;
}

function leaves(node: unknown, prefix: string, out: Map<string, string>) {
  if (typeof node === "string") out.set(prefix, node);
  else if (node && typeof node === "object")
    for (const [k, v] of Object.entries(node as Tree)) leaves(v, prefix ? `${prefix}.${k}` : k, out);
}

// resolve follows `$t(key)` nesting, as i18next does.
function resolve(tree: Tree, text: string, depth = 0): string {
  if (depth > 5) return text;
  return text.replace(/\$t\(([^),]+)[^)]*\)/g, (_, k: string) => {
    const v = lookup(tree, k.trim());
    return typeof v === "string" ? resolve(tree, v, depth + 1) : "";
  });
}

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.(test|stories)\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

// constsOf: the `const X = "prefix."` constants a file declares, plus the ones
// it imports from a sibling module (`import { K } from "../words"`).
function constsOf(file: string, text: string, depth = 0): Map<string, string> {
  const consts = new Map<string, string>();
  for (const m of text.matchAll(/const ([A-Za-z_]\w*) = "([\w.]+\.)"/g)) consts.set(m[1]!, m[2]!);
  if (depth > 2) return consts;
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(\.{1,2}\/[^"]+)"/g)) {
    const names = m[1]!.split(",").map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/));
    for (const ext of [".ts", ".tsx", "/index.ts"]) {
      const target = join(dirname(file), m[2]! + ext);
      let src: string;
      try {
        src = readFileSync(target, "utf8");
      } catch {
        continue;
      }
      const theirs = constsOf(target, src, depth + 1);
      for (const [orig, local] of names) {
        const v = theirs.get(orig!);
        if (v) consts.set(local ?? orig!, v);
      }
      break;
    }
  }
  return consts;
}

// referencedKeys: candidate keys per source file under core/ and business/retail.
function referencedKeys(tree: Tree): Map<string, string> {
  const keys = new Map<string, string>(); // key -> first file
  const files = [...sources(join(SRC, "core")), ...sources(join(SRC, "business", "retail"))];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const where = relative(SRC, file).split(sep).join("/");
    const consts = constsOf(file, text);
    const cands: string[] = [];
    for (const m of text.matchAll(/["']([a-zA-Z][\w]*(?:\.[\w]+)+)["']/g)) cands.push(m[1]!);
    for (const m of text.matchAll(/`([^`]*)`/g)) {
      let s = m[1]!;
      s = s.replace(/^\$\{(\w+)\}/, (all, c: string) => consts.get(c) ?? all);
      const stat = s.split("${")[0]!;
      if (/^[a-zA-Z][\w.]*$/.test(stat)) cands.push(stat.replace(/\.$/, "") + (stat.endsWith(".") || s.includes("${") ? ".*" : ""));
    }
    for (const c of cands) {
      const sub = c.endsWith(".*");
      const key = sub ? c.slice(0, -2) : c;
      const node = lookup(tree, key);
      if (node === undefined) continue;
      if (typeof node === "string") {
        if (!keys.has(key)) keys.set(key, where);
      } else if (sub || typeof node === "object") {
        // A subtree reached by a dynamic key (`${K}kinds.${k}`) or passed as a
        // prefix: every leaf under it may be shown.
        const l = new Map<string, string>();
        leaves(node, key, l);
        for (const k of l.keys()) if (!keys.has(k)) keys.set(k, where);
      }
    }
  }
  return keys;
}

const allowed = (key: string) => Object.keys(ALLOWED).some((a) => key.startsWith(a));

// rawHits: every referenced text with a pharmacy word, allow-listed or not.
function rawHits(lang: "en" | "id"): { key: string; line: string }[] {
  const tree = treeFor(lang);
  const out: { key: string; line: string }[] = [];
  for (const [key, file] of referencedKeys(tree)) {
    if (key.startsWith("glossaryPharmacy")) continue;
    const raw = lookup(tree, key);
    if (typeof raw !== "string") continue;
    const text = resolve(tree, raw);
    if (PATTERN.test(text)) out.push({ key, line: `${key} (${file}): ${text}` });
  }
  return out;
}

const hits = (lang: "en" | "id") =>
  rawHits(lang)
    .filter((h) => !allowed(h.key))
    .map((h) => h.line)
    .sort();

// Each scan reads every source file: well under a second alone, but in the
// full parallel suite on a loaded PC it passed vitest's 5 s default.
const SCAN_TIMEOUT = 30_000;

describe("retail wording guard @RETAIL-1", () => {
  for (const lang of ["id", "en"] as const) {
    it(`no pharmacy word in a retail shop's ${lang} texts`, () => {
      const found = hits(lang);
      if (process.env.RETAIL_WORDING_REPORT) console.log(found.join("\n"));
      expect(found).toEqual([]);
    }, SCAN_TIMEOUT);
  }

  it("finds a pharmacy word and resolves the retail glossary", () => {
    expect(PATTERN.test("Salah obat, kemasan rusak")).toBe(true);
    expect(PATTERN.test("Salah barang, kemasan rusak")).toBe(false);
    expect(resolve(treeFor("id"), "Tambah $t(glossary.group) dulu")).toBe("Tambah kelompok dulu");
  });

  it("every allow-list entry still matches a text (no stale entries)", () => {
    const keys = [...rawHits("id"), ...rawHits("en")].map((h) => h.key);
    expect(Object.keys(ALLOWED).filter((a) => !keys.some((k) => k.startsWith(a)))).toEqual([]);
  }, SCAN_TIMEOUT);
});
