import type { TFunction } from "i18next";

import type { Category } from "@gen/inventory_iface/v1/category_pb";

import { subsOf } from "./tree";

// The add / edit category form's logic: reading the fields and the checks
// answered next to each field. Only two levels exist: a parent must be a
// group, and a group that has sub-categories stays a group. The server checks
// the same again (category.* tokens land on the same fields).

export const fields = ["name", "parent", "note"] as const;
export type Field = (typeof fields)[number];

export interface CatForm {
  name: string;
  // parent is a group's id, or "" for a group.
  parent: string;
  note: string;
  rx: boolean;
}

export type FormErrors = Partial<Record<Field, string>>;

export const NAME_MAX = 80;
export const NOTE_MAX = 200;

export function readForm(data: FormData): CatForm {
  const get = (f: string) => String(data.get(f) ?? "").trim();
  return { name: get("name"), parent: get("parent"), note: get("note"), rx: data.get("rx") !== null };
}

export const formOf = (c: Category): CatForm => ({ name: c.name, parent: c.parentId, note: c.note, rx: c.prescriptionOnly });

const same = (a: string, b: string) => a.localeCompare(b, "id", { sensitivity: "base" }) === 0;

type T = TFunction;

// checkForm: a name (at most 80), not used by another active category under
// the same parent; a note of at most 200; a parent that is an active group.
export function checkForm(form: CatForm, list: readonly Category[], t: T, editing?: Category): FormErrors {
  const errors: FormErrors = {};
  if (form.name === "") errors.name = t("serverErrors.category.required");
  else if (form.name.length > NAME_MAX) errors.name = t("serverErrors.category.nameTooLong");
  else if (list.some((c) => c.active && c.id !== editing?.id && c.parentId === form.parent && same(c.name, form.name))) {
    errors.name = t("serverErrors.category.nameTaken");
  }
  if (form.note.length > NOTE_MAX) errors.note = t("serverErrors.category.noteTooLong");
  if (form.parent !== "") {
    const p = list.find((c) => c.id === form.parent && c.active);
    if (!p || p.parentId !== "" || p.id === editing?.id) errors.parent = t("serverErrors.category.parentNotGroup");
    else if (editing && subsOf(list, editing.id).length > 0) errors.parent = t("serverErrors.category.groupHasSubcategories");
  }
  return errors;
}

// fieldOf maps the server catalog's field name onto this form's inputs.
export function fieldOf(field: string | undefined): Field | undefined {
  return (fields as readonly string[]).includes(field ?? "") ? (field as Field) : undefined;
}
