import type { Category } from "@gen/inventory_iface/v1/category_pb";

// The two-level category tree (groups and their sub-categories) as the
// product list and form use it. A product may sit in a group or in a
// sub-category.

export interface CategoryOption {
  id: string;
  // "Obat keras › Antibiotik" for a sub-category, the plain name for a group.
  label: string;
  archived: boolean;
}

export interface CategoryGroupOptions {
  group: CategoryOption;
  subs: CategoryOption[];
}

const byName = (a: Category, b: Category) => a.name.localeCompare(b.name, "id", { sensitivity: "base" });

// categoryTree groups the categories for a <select> with <optgroup>s: each
// group first (choosable itself), then its sub-categories. With
// `keep`, an archived category with that id stays in (an edit page naming a
// product's archived category); other archived ones are left out.
export function categoryTree(all: readonly Category[], keep = ""): CategoryGroupOptions[] {
  const shown = all.filter((c) => c.active || c.id === keep);
  const groups = shown.filter((c) => !c.parentId).sort(byName);
  return groups.map((g) => ({
    group: { id: g.id, label: g.name, archived: !g.active },
    subs: shown
      .filter((c) => c.parentId === g.id)
      .sort(byName)
      .map((s) => ({ id: s.id, label: `${g.name} › ${s.name}`, archived: !s.active })),
  }));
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
