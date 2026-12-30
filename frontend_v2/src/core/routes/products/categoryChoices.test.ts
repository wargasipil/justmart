import { create } from "@bufbuild/protobuf";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { CategorySchema } from "@gen/inventory_iface/v1/category_pb";

import { groupEchoes } from "../../components/choiceGroups";
import { categoryChoices, categoryTree } from "./categories";

// Card P9 (v2.1.2, a client's "category show 2 Times"): ChoiceSelect draws an
// item's `group` as a heading, and the category lists put the group again as
// the first choice under it ("Obat keras" / "Obat keras") and every
// sub-category with the heading in front ("Obat keras › Antibiotik").

const cat = (id: string, name: string, parentId = "", active = true) => create(CategorySchema, { id, name, parentId, active });
const all = [
  cat("g1", "Obat keras"),
  cat("s1", "Antibiotik", "g1"),
  cat("s2", "Antivirus", "g1"),
  cat("g2", "Vitamin"),
  cat("g3", "Lama", "", false),
  cat("s3", "Kuno", "g1", false),
];

const formWords = (keep = "") => ({
  wholeGroup: (name: string) => `${name} (seluruh grup)`,
  groupSelected: (name: string) => name,
  archived: (name: string) => `${name} (diarsipkan)`,
  keep,
});
const filterWords = { wholeGroup: (name: string) => `${name} (semua)` };

describe("category choices", () => {
  it("product form: each group once, subs by their own name, the field names the whole path @CHOICE-5", () => {
    const items = categoryChoices(categoryTree(all), formWords());
    expect(items.map((i) => [i.group, i.label, i.selectedLabel ?? i.label])).toEqual([
      ["Obat keras", "Obat keras (seluruh grup)", "Obat keras"],
      ["Obat keras", "Antibiotik", "Obat keras › Antibiotik"],
      ["Obat keras", "Antivirus", "Obat keras › Antivirus"],
      ["Vitamin", "Vitamin (seluruh grup)", "Vitamin"],
    ]);
    // A group with no sub-categories shows once (one choice, one heading).
    expect(items.filter((i) => i.label.includes("Vitamin"))).toHaveLength(1);
    expect(items.some((i) => i.disabled)).toBe(false);
  });

  it("product form: the product's own archived category stays, marked @CHOICE-5", () => {
    const sub = categoryChoices(categoryTree(all, "s3"), formWords("s3")).find((i) => i.value === "s3");
    expect(sub).toMatchObject({ label: "Kuno (diarsipkan)", selectedLabel: "Obat keras › Kuno (diarsipkan)", group: "Obat keras" });
    const grp = categoryChoices(categoryTree(all, "g3"), formWords("g3")).find((i) => i.value === "g3");
    expect(grp).toMatchObject({ label: "Lama (seluruh grup) (diarsipkan)", selectedLabel: "Lama (diarsipkan)", group: "Lama" });
    expect(grp?.disabled).toBeUndefined();
  });

  it("product filter: the group reads \"(semua)\", subs their own name, the field the whole path @CHOICE-6", () => {
    const items = categoryChoices(categoryTree(all), filterWords);
    expect(items.map((i) => [i.group, i.label, i.selectedLabel ?? i.label])).toEqual([
      ["Obat keras", "Obat keras (semua)", "Obat keras (semua)"],
      ["Obat keras", "Antibiotik", "Obat keras › Antibiotik"],
      ["Obat keras", "Antivirus", "Obat keras › Antivirus"],
      ["Vitamin", "Vitamin (semua)", "Vitamin (semua)"],
    ]);
  });
});

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

describe("grouped choice lists never repeat their heading", () => {
  it("groupEchoes finds the old layout and passes both category lists @CHOICE-7", () => {
    const old = [
      { value: "g1", label: "Obat keras", group: "Obat keras" },
      { value: "s1", label: "Obat keras › Antibiotik", group: "Obat keras" },
      { value: "g2", label: "Vitamin", group: "Vitamin" },
      { value: "x", label: "Tanpa kategori" },
    ];
    expect(groupEchoes(old)).toEqual(["Obat keras: Obat keras", "Obat keras: Obat keras › Antibiotik", "Vitamin: Vitamin"]);
    for (const keep of ["", "s3", "g3"]) {
      expect(groupEchoes(categoryChoices(categoryTree(all, keep), formWords(keep)))).toEqual([]);
      expect(groupEchoes(categoryChoices(categoryTree(all, keep), filterWords))).toEqual([]);
    }
  });

  it("every grouped category select builds its items through categoryChoices @CHOICE-7", () => {
    // A ChoiceSelect item whose heading is a category group (`group:
    // group.label` / `group: g.name`) may only be built in categories.ts; the
    // three lists that show categories must call categoryChoices.
    const offenders: string[] = [];
    const users: string[] = [];
    for (const f of sources(SRC)) {
      const rel = relative(SRC, f).replace(/\\/g, "/");
      const code = readFileSync(f, "utf8");
      if (rel === "core/routes/products/categories.ts") continue;
      if (/group:\s*(group\.(label|name)|g\.(label|name))\b/.test(code)) offenders.push(rel);
      if (/\bcategoryTree\(/.test(code)) users.push(rel);
      if (/\bcategoryTree\(/.test(code) && !/\bcategoryChoices\(/.test(code)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
    expect(users.sort()).toEqual([
      "core/routes/products/form/InfoSection.tsx",
      "core/routes/products/parts/FilterButton.tsx",
      "core/routes/products/parts/PhoneFilters.tsx",
    ]);
  });
});
