import type { Category } from "@gen/inventory_iface/v1/category_pb";

import type { ChoiceItem } from "../../components/ChoiceSelect";

// The two-level category tree (groups and their sub-categories) as the
// product list and form use it. A product may sit in a group or in a
// sub-category.

export interface CategoryOption {
  id: string;
  // "Obat keras › Antibiotik" for a sub-category, the plain name for a group.
  label: string;
  // The category's own name ("Antibiotik"): how a choice reads under its
  // group's heading.
  name: string;
  archived: boolean;
}

export interface CategoryGroupOptions {
  group: CategoryOption;
  subs: CategoryOption[];
}

const byName = (a: Category, b: Category) => a.name.localeCompare(b.name, "id", { sensitivity: "base" });

// categoryTree groups the categories for a select with groups: each
// group first (choosable itself), then its sub-categories. With
// `keep`, an archived category with that id stays in (an edit page naming a
// product's archived category); other archived ones are left out.
export function categoryTree(all: readonly Category[], keep = ""): CategoryGroupOptions[] {
  const shown = all.filter((c) => c.active || c.id === keep);
  const groups = shown.filter((c) => !c.parentId).sort(byName);
  return groups.map((g) => ({
    group: { id: g.id, label: g.name, name: g.name, archived: !g.active },
    subs: shown
      .filter((c) => c.parentId === g.id)
      .sort(byName)
      .map((s) => ({ id: s.id, label: `${g.name} › ${s.name}`, name: s.name, archived: !s.active })),
  }));
}

export interface CategoryChoiceWords {
  // The group itself as a choice under its own heading: "Obat keras (seluruh
  // grup)". Never the bare group name: that read as the group shown twice
  // (card P9, a client's "category show 2 Times").
  wholeGroup(name: string): string;
  // What the closed field shows once the group is picked; the choice's own
  // text when left out.
  groupSelected?(name: string): string;
  // Marks an archived category ("Antibiotik (diarsipkan)").
  archived?(name: string): string;
  // An archived group that stays choosable (the product's own).
  keep?: string;
}

// categoryChoices turns the tree into ChoiceSelect items: one heading per
// group, the group itself first under it, then each sub-category by its own
// name ("Antibiotik", never "Obat keras › Antibiotik" under "Obat keras").
// The closed field still names the whole path (`selectedLabel`). Every
// grouped category select goes through here (product form, product filter on
// desktop and phone); groupEchoes guards the result.
export function categoryChoices(tree: readonly CategoryGroupOptions[], words: CategoryChoiceWords): ChoiceItem[] {
  const mark = (o: CategoryOption, text: string) => (o.archived && words.archived ? words.archived(text) : text);
  return tree.flatMap(({ group, subs }) => [
    {
      value: group.id,
      label: mark(group, words.wholeGroup(group.name)),
      ...(words.groupSelected && { selectedLabel: mark(group, words.groupSelected(group.name)) }),
      ...(group.archived && group.id !== words.keep && { disabled: true }),
      group: group.label,
    },
    ...subs.map((s) => ({
      value: s.id,
      label: mark(s, s.name),
      selectedLabel: mark(s, s.label),
      group: group.label,
    })),
  ]);
}

// categoryPath names a category with its group: "Obat keras › Antibiotik".
export function categoryPath(all: readonly Category[], id: string): string {
  const c = all.find((x) => x.id === id);
  if (!c) return "";
  const g = c.parentId ? all.find((x) => x.id === c.parentId) : undefined;
  return g ? `${g.name} › ${c.name}` : c.name;
}

// categoryName is the category's own name (the list's column).
export const categoryName = (all: readonly Category[], id: string) => all.find((c) => c.id === id)?.name ?? "";

// needsRx is the category's selling rule (its own flag, or its group's): the
// default of the form's "Requires prescription" switch in pharmacy mode.
export function needsRx(all: readonly Category[], id: string): boolean {
  const c = all.find((x) => x.id === id);
  if (!c) return false;
  if (c.prescriptionOnly) return true;
  const g = c.parentId ? all.find((x) => x.id === c.parentId) : undefined;
  return g?.prescriptionOnly ?? false;
}
