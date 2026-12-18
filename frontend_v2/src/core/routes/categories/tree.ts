import type { Category } from "@gen/inventory_iface/v1/category_pb";

// The rules of the category tree (no React here): two levels only, a group's
// count is its own products plus its sub-categories', and a category is
// archived only when it is empty (the server refuses otherwise).

// CategoryRow is one row of the list: the category, the active products it
// holds (a group's sub-categories' included) and its sub-category count.
export interface CategoryRow {
  c: Category;
  count: number;
  subs: number;
}

export const isGroup = (c: Pick<Category, "parentId">) => c.parentId === "";

// subsOf lists a group's active sub-categories.
export const subsOf = (list: readonly Category[], id: string) => list.filter((c) => c.active && c.parentId === id);

// groupsOf lists the active groups: the only categories that can hold
// sub-categories.
export const groupsOf = (list: readonly Category[]) => list.filter((c) => c.active && isGroup(c));

// countOf: Category.product_count is the products DIRECTLY in a category; a
// group shows its own plus its active sub-categories'.
export function countOf(list: readonly Category[], c: Category): number {
  if (!isGroup(c)) return c.productCount;
  return subsOf(list, c.id).reduce((sum, s) => sum + s.productCount, c.productCount);
}

// rowsOf gives the list's rows: the active categories, or the archived ones.
export function rowsOf(list: readonly Category[], archived = false): CategoryRow[] {
  return list
    .filter((c) => c.active !== archived)
    .map((c) => ({ c, count: countOf(list, c), subs: isGroup(c) ? subsOf(list, c.id).length : 0 }));
}

// ArchiveCheck says whether a category can be archived. The counts come from
// the list already on screen; the server checks again (category.has_products /
// has_subcategories).
export type ArchiveCheck = { ok: true } | { ok: false; reason: "products" | "subs"; n: number };

export function archiveCheck(list: readonly Category[], c: Category): ArchiveCheck {
  const subs = isGroup(c) ? subsOf(list, c.id).length : 0;
  if (subs > 0) return { ok: false, reason: "subs", n: subs };
  return c.productCount > 0 ? { ok: false, reason: "products", n: c.productCount } : { ok: true };
}

// noteOf is the list's Description: "Perlu resep" first when the category is
// marked prescription-only, then its own note. rxText is null where the pack
// sells nothing on prescription (retail): the mark is not shown there, even on
// a category marked while the shop was a pharmacy.
export function noteOf(c: Pick<Category, "note" | "prescriptionOnly">, rxText: string | null): string {
  if (!c.prescriptionOnly || rxText === null) return c.note;
  return c.note ? `${rxText} · ${c.note}` : rxText;
}

// parentChoices are the groups a category may sit under: every active group
// but itself. A group with sub-categories gets none (it stays a group).
export function parentChoices(list: readonly Category[], editing?: Category): Category[] {
  if (editing && subsOf(list, editing.id).length > 0) return [];
  return groupsOf(list).filter((g) => g.id !== editing?.id);
}
